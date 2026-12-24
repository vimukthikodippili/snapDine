import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AuditActorType,
  AuditCategory,
  AuditOutcome,
  AuditSeverity,
} from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditActor, AuditContext, PendingAudit } from './audit-context';
import { AuditSink } from './audit-sink';
import { diffFields, type Changes } from './lib/diff';
import { redact } from './lib/redact';
import { defaultSeverity, summarize, type SummaryVars } from './lib/summaries';
import { TRACKED_MODELS, type TrackedModelName } from './lib/tracked-models';
import { ulid } from './lib/ulid';

type Db = Prisma.TransactionClient | PrismaService;
export type AuditRow = Prisma.AuditLogCreateManyInput;

export interface AuditEntityRef {
  type: string;
  id?: string | null;
  label?: string | null;
}

export interface RecordInput {
  category: AuditCategory;
  action: string;
  /** Defaults to the caller's restaurant (token or override). */
  restaurantId?: string | null;
  severity?: AuditSeverity;
  outcome?: AuditOutcome;
  entity?: AuditEntityRef | null;
  /** A ready sentence; otherwise built from the action's template + vars. */
  summary?: string;
  vars?: SummaryVars;
  reason?: string | null;
  changes?: Changes | null;
  metadata?: Record<string, unknown> | null;
  /** Someone other than the signed-in user (login, PIN approver, jobs). */
  actor?: AuditActor;
  /** Request-level fields (set by the request logger only). */
  request?: {
    method?: string | null;
    route?: string | null;
    statusCode?: number | null;
    durationMs?: number | null;
  };
}

export interface ChangeInput {
  model: TrackedModelName;
  /** null for a create. */
  before: Record<string, unknown> | null;
  /** null for a delete. */
  after: Record<string, unknown> | null;
  action?: string;
  severity?: AuditSeverity;
  reason?: string | null;
  restaurantId?: string | null;
  metadata?: Record<string, unknown> | null;
  vars?: SummaryVars;
}

/** Listener for rows once they are durably written (live view, alerts). */
export type AuditWrittenListener = (
  rows: PendingAudit[],
) => void | Promise<void>;

const NAME_TTL_MS = 60_000;

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  private readonly names = new Map<
    string,
    { name: string | null; at: number }
  >();
  private readonly listeners: AuditWrittenListener[] = [];

  constructor(
    private readonly prisma: PrismaService,
    readonly ctx: AuditContext,
    private readonly sink: AuditSink,
  ) {
    this.sink.onFlushed((rows) => this.announce(rows.map(toPending)));
  }

  onWritten(listener: AuditWrittenListener): void {
    this.listeners.push(listener);
  }

  /**
   * One event that isn't a plain row change (sign-in, export, approval …).
   *  - with `db`: inside the caller's transaction (rolls back with it);
   *  - `critical`: written now, and a failure fails the caller (fail safe);
   *  - otherwise queued through the sink (never slows the request).
   */
  async record(
    input: RecordInput,
    opts: { db?: Db; critical?: boolean } = {},
  ): Promise<string | null> {
    const row = await this.buildRow(input);
    if (!row) return null;
    if (opts.db) {
      await opts.db.auditLog.create({ data: row });
      this.defer(row);
      return row.id;
    }
    if (opts.critical) {
      await this.prisma.auditLog.create({ data: row });
      void this.announce([toPending(row)]);
      return row.id;
    }
    this.sink.enqueue(row);
    return row.id;
  }

  /**
   * A tracked model changed, written in the caller's transaction. Returns
   * null (and writes nothing) when no tracked field actually moved.
   */
  async change(db: Db, input: ChangeInput): Promise<string | null> {
    const model = TRACKED_MODELS[input.model];
    const kind = !input.before
      ? 'created'
      : !input.after
        ? 'deleted'
        : 'updated';
    const changes = diffFields(input.before, input.after, {
      ignore: model.ignore,
      mask: 'mask' in model ? model.mask : [],
    });
    if (kind === 'updated' && Object.keys(changes).length === 0) return null;

    const row = (input.after ?? input.before)!;
    const semantic =
      kind === 'updated' && 'fieldActions' in model
        ? model.fieldActions.find((f) => f.field in changes)
        : undefined;
    const action =
      input.action ?? semantic?.action ?? `${model.actionPrefix}.${kind}`;
    const moved = semantic ? changes[semantic.field] : undefined;

    return this.record(
      {
        category: model.category,
        action,
        restaurantId:
          input.restaurantId ??
          (row.restaurantId as string | undefined) ??
          (model.entityType === 'Restaurant' ? (row.id as string) : null),
        severity:
          input.severity ??
          (semantic && 'severity' in semantic
            ? (semantic.severity as AuditSeverity)
            : undefined),
        entity: {
          type: model.entityType,
          id: (row.id as string | undefined) ?? null,
          label: model.label(row),
        },
        changes:
          kind === 'updated'
            ? changes
            : kind === 'created'
              ? changesOf(changes, 'to')
              : changesOf(changes, 'from'),
        reason: input.reason,
        metadata: input.metadata,
        vars: { from: moved?.from, to: moved?.to, ...input.vars },
      },
      { db },
    );
  }

  /** Runs a job with a SYSTEM actor; its in-transaction entries are announced after. */
  async runAsSystem<T>(
    name: string,
    fn: () => Promise<T>,
    restaurantId?: string,
  ): Promise<T> {
    return this.ctx.runAsSystem(
      name,
      async () => {
        try {
          return await fn();
        } finally {
          await this.flushPending();
        }
      },
      restaurantId,
    );
  }

  /**
   * Announces in-transaction rows that actually committed. Called when the
   * response finishes (or a job ends); a rolled-back row simply isn't found.
   */
  async flushPending(): Promise<void> {
    const pending = this.ctx.get('pending');
    if (!pending?.length) return;
    this.ctx.set('pending', []);
    const since = new Date(
      Math.min(...pending.map((p) => p.occurredAt.getTime())),
    );
    const found = await this.prisma.auditLog
      .findMany({
        where: {
          id: { in: pending.map((p) => p.id) },
          occurredAt: { gte: since },
        },
        select: { id: true },
      })
      .catch(() => []);
    const committed = new Set(found.map((f) => f.id));
    void this.announce(pending.filter((p) => committed.has(p.id)));
  }

  /** Builds the full row (actor + request snapshot, redacted metadata, summary). */
  async buildRow(
    input: RecordInput,
  ): Promise<(AuditRow & { id: string; occurredAt: Date }) | null> {
    const restaurantId = input.restaurantId ?? this.ctx.restaurantId();
    if (!restaurantId) {
      this.logger.warn(
        { action: input.action },
        'audit entry without a restaurant skipped',
      );
      return null;
    }
    const actor = input.actor ?? this.ctx.actor();
    const actorName =
      actor.name ??
      (actor.id && actor.type !== AuditActorType.CUSTOMER
        ? await this.nameOf(actor.id)
        : null);
    const req = this.ctx.request();
    const occurredAt = new Date();
    const entityLabel = input.entity?.label ?? null;
    const summary =
      input.summary ??
      summarize(input.action, {
        actor:
          actorName ??
          (actor.type === AuditActorType.SYSTEM ? 'The system' : null),
        entity: entityLabel,
        reason: input.reason,
        ...input.vars,
      });
    return {
      id: ulid(occurredAt.getTime()),
      occurredAt,
      restaurantId,
      actorType: actor.type,
      actorId: actor.id,
      actorName,
      actorRole: actor.role,
      category: input.category,
      action: input.action,
      severity: input.severity ?? defaultSeverity(input.action),
      outcome: input.outcome ?? AuditOutcome.SUCCESS,
      entityType: input.entity?.type ?? null,
      entityId: input.entity?.id ?? null,
      entityLabel,
      summary: summary.slice(0, 500),
      changes: (input.changes && Object.keys(input.changes).length
        ? input.changes
        : undefined) as unknown as Prisma.InputJsonValue | undefined,
      reason: input.reason?.slice(0, 500) ?? null,
      metadata: input.metadata
        ? (redact(input.metadata) as Prisma.InputJsonValue)
        : undefined,
      requestId: req.requestId,
      method: input.request?.method ?? req.method,
      route: input.request?.route ?? req.route,
      statusCode: input.request?.statusCode ?? null,
      durationMs: input.request?.durationMs ?? null,
      ip: req.ip,
      userAgent: req.userAgent?.slice(0, 300) ?? null,
      deviceId: req.deviceId,
    };
  }

  /** Name snapshot ("Nimal Perera"), cached briefly. */
  async nameOf(userId: string): Promise<string | null> {
    const hit = this.names.get(userId);
    if (hit && Date.now() - hit.at < NAME_TTL_MS) return hit.name;
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, email: true },
    });
    const name = u
      ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email
      : null;
    // Only hits are cached: a user created in a still-open transaction
    // (invite accept) is invisible here for a moment, and caching that miss
    // would leave their next minute of entries nameless.
    if (name) {
      if (this.names.size > 5_000) this.names.clear();
      this.names.set(userId, { name, at: Date.now() });
    }
    return name;
  }

  private defer(row: AuditRow & { id: string; occurredAt: Date }): void {
    const pending = this.ctx.get('pending');
    if (pending) pending.push(toPending(row));
    // Outside any request/job context there's nothing to wait for.
    else void this.announce([toPending(row)]);
  }

  private async announce(rows: PendingAudit[]): Promise<void> {
    if (!rows.length) return;
    for (const listener of this.listeners) {
      try {
        await listener(rows);
      } catch (error) {
        this.logger.error({ err: error }, 'audit listener failed');
      }
    }
  }
}

function toPending(row: AuditRow): PendingAudit {
  return {
    id: row.id,
    restaurantId: row.restaurantId,
    category: row.category as AuditCategory,
    severity: (row.severity ?? AuditSeverity.INFO) as AuditSeverity,
    occurredAt: new Date(row.occurredAt ?? Date.now()),
  };
}

/** For creates/deletes, keep only the side that exists (less noise in the drawer). */
function changesOf(changes: Changes, side: 'from' | 'to'): Changes {
  const out: Changes = {};
  for (const [k, v] of Object.entries(changes)) {
    out[k] =
      side === 'to' ? { from: null, to: v.to } : { from: v.from, to: null };
  }
  return out;
}
