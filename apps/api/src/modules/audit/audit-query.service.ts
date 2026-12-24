import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AUDIT_LIMITS,
  AUDIT_SAVED_VIEWS,
  AuditActorType,
  AuditCategory,
  AuditEntryDetail,
  AuditEntryView,
  AuditOutcome,
  AuditPage,
  AuditSeverity,
  ErrorCode,
  AuditPerson,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuditScope } from './audit-scope';
import { AuditQueryDto } from './dto/audit.dto';
import { ULID_PATTERN, ulidTime } from './lib/ulid';

const DAY = 86_400_000;
const DEFAULT_RETENTION_DAYS = 30;

interface Row {
  id: string;
  occurredAt: Date;
  actorType: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  category: string;
  action: string;
  severity: string;
  outcome: string;
  entityType: string | null;
  entityId: string | null;
  entityLabel: string | null;
  summary: string;
  changes: Prisma.JsonValue;
  reason: string | null;
  metadata: Prisma.JsonValue;
  requestId: string;
  method: string | null;
  route: string | null;
  statusCode: number | null;
  durationMs: number | null;
  ip: string | null;
  userAgent: string | null;
  deviceId: string | null;
}

const COLUMNS = Prisma.sql`
  id, "occurredAt", "actorType"::text AS "actorType", "actorId", "actorName", "actorRole",
  category::text AS category, action, severity::text AS severity, outcome::text AS outcome,
  "entityType", "entityId", "entityLabel", summary, changes, reason, metadata, "requestId",
  method, route, "statusCode", "durationMs", ip, "userAgent", "deviceId"`;

export function toEntryView(r: Row): AuditEntryView {
  return {
    id: r.id,
    occurredAt: r.occurredAt.toISOString(),
    actor: {
      type: r.actorType as AuditActorType,
      id: r.actorId,
      name: r.actorName,
      role: r.actorRole,
    },
    category: r.category as AuditCategory,
    action: r.action,
    severity: r.severity as AuditSeverity,
    outcome: r.outcome as AuditOutcome,
    entity: r.entityType
      ? { type: r.entityType, id: r.entityId, label: r.entityLabel }
      : null,
    summary: r.summary,
    changes: (r.changes as unknown as AuditEntryView['changes']) ?? null,
    reason: r.reason,
    metadata: (r.metadata as unknown as AuditEntryView['metadata']) ?? null,
    request: {
      id: r.requestId,
      method: r.method,
      route: r.route,
      statusCode: r.statusCode,
      durationMs: r.durationMs,
      ip: r.ip,
      userAgent: r.userAgent,
      deviceId: r.deviceId,
    },
  };
}

export function encodeCursor(row: { occurredAt: Date; id: string }): string {
  return Buffer.from(`${row.occurredAt.toISOString()}|${row.id}`).toString(
    'base64url',
  );
}

export function decodeCursor(cursor: string): { at: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, 'base64url')
    .toString('utf8')
    .split('|');
  const at = new Date(iso ?? '');
  if (!id || Number.isNaN(at.getTime()) || id.length > 40) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'That page link is no longer valid. Reload the list.',
    );
  }
  return { at, id };
}

/** "fried ric" → "fried:* & ric:*" (letters/digits only, so it's injection-safe). */
export function toTsQuery(q: string): string | null {
  const tokens =
    q
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.slice(0, 6) ?? [];
  return tokens.length ? tokens.map((t) => `${t}:*`).join(' & ') : null;
}

@Injectable()
export class AuditQueryService {
  constructor(private readonly prisma: PrismaService) {}

  /** How far back this restaurant's plan reaches. */
  async retention(
    restaurantId: string,
  ): Promise<{ days: number; start: Date }> {
    const r = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { subscriptionPlan: { select: { auditRetentionDays: true } } },
    });
    const days =
      r?.subscriptionPlan?.auditRetentionDays ?? DEFAULT_RETENTION_DAYS;
    return { days, start: new Date(Date.now() - days * DAY) };
  }

  async list(
    scope: AuditScope,
    q: AuditQueryDto,
    opts: { defaultDays?: number } = {},
  ): Promise<AuditPage> {
    const { days, start: retentionStart } = await this.retention(
      scope.restaurantId,
    );
    const to = q.to ? new Date(q.to) : new Date();
    let from = q.from
      ? new Date(q.from)
      : new Date(
          to.getTime() -
            (opts.defaultDays ?? AUDIT_LIMITS.defaultRangeDays) * DAY,
        );
    if (from > to)
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        '"From" must be before "to".',
      );
    if (from < retentionStart) from = retentionStart;
    const limit = q.limit ?? AUDIT_LIMITS.pageDefault;

    const where = this.where(scope, q, from, to);
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      where.push(Prisma.sql`("occurredAt", id) < (${c.at}, ${c.id})`);
    }
    const rows = await this.prisma.$queryRaw<Row[]>`
      SELECT ${COLUMNS} FROM audit_log
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY "occurredAt" DESC, id DESC
      LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit);
    return {
      items: page.map(toEntryView),
      nextCursor:
        rows.length > limit ? encodeCursor(page[page.length - 1]!) : null,
      from: from.toISOString(),
      to: to.toISOString(),
      retentionStart: retentionStart.toISOString(),
      retentionDays: days,
    };
  }

  async detail(scope: AuditScope, id: string): Promise<AuditEntryDetail> {
    const { start } = await this.retention(scope.restaurantId);
    // A ULID carries its own timestamp: pin the partition instead of probing all.
    const pin = ULID_PATTERN.test(id)
      ? Prisma.sql` AND "occurredAt" = ${new Date(ulidTime(id))}`
      : Prisma.empty;
    const [row] = await this.prisma.$queryRaw<Row[]>`
      SELECT ${COLUMNS} FROM audit_log
      WHERE "restaurantId" = ${scope.restaurantId} AND id = ${id}${pin}
        AND category::text = ANY(${scope.categories}::text[])
        AND "occurredAt" >= ${start}
      LIMIT 1`;
    if (!row)
      throw AppException.notFound(
        ErrorCode.NOT_FOUND,
        'That activity entry doesn’t exist or is outside what you can see.',
      );
    const related = await this.prisma.$queryRaw<Row[]>`
      SELECT ${COLUMNS} FROM audit_log
      WHERE "restaurantId" = ${scope.restaurantId} AND "requestId" = ${row.requestId}
        AND id <> ${row.id}
        AND category::text = ANY(${scope.categories}::text[])
        AND "occurredAt" BETWEEN ${new Date(row.occurredAt.getTime() - DAY)} AND ${new Date(row.occurredAt.getTime() + DAY)}
      ORDER BY "occurredAt" ASC, id ASC
      LIMIT 50`;
    return { entry: toEntryView(row), related: related.map(toEntryView) };
  }

  /** Every entry about one thing, across the plan's whole window. */
  entityHistory(
    scope: AuditScope,
    entityType: string,
    entityId: string,
    q: AuditQueryDto,
  ): Promise<AuditPage> {
    return this.list(
      scope,
      { ...q, entityType, entityId, requests: false },
      { defaultDays: 3650 },
    );
  }

  actorActivity(
    scope: AuditScope,
    actorId: string,
    q: AuditQueryDto,
  ): Promise<AuditPage> {
    return this.list(scope, { ...q, actorId }, { defaultDays: 30 });
  }

  /** People who can appear in the log, for the "person" filter. */
  async people(restaurantId: string): Promise<AuditPerson[]> {
    const users = await this.prisma.user.findMany({
      where: { restaurantId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
        isOwner: true,
        isActive: true,
      },
      orderBy: [{ isActive: 'desc' }, { firstName: 'asc' }],
    });
    return users.map((u) => ({
      id: u.id,
      name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
      role:
        u.role === 'RESTAURANT_ADMIN'
          ? u.isOwner
            ? 'OWNER'
            : 'MANAGER'
          : u.role,
      isActive: u.isActive,
    }));
  }

  private where(
    scope: AuditScope,
    q: AuditQueryDto,
    from: Date,
    to: Date,
  ): Prisma.Sql[] {
    const where: Prisma.Sql[] = [
      // Tenant boundary: always from the verified token / grant, never the query.
      Prisma.sql`"restaurantId" = ${scope.restaurantId}`,
      Prisma.sql`"occurredAt" >= ${from}`,
      Prisma.sql`"occurredAt" <= ${to}`,
      Prisma.sql`category::text = ANY(${scope.categories}::text[])`,
    ];
    const view = q.view ? AUDIT_SAVED_VIEWS[q.view] : null;
    const categories = [...(q.category ?? []), ...(view?.categories ?? [])];
    if (categories.length)
      where.push(Prisma.sql`category::text = ANY(${categories}::text[])`);
    if (view?.actions?.length)
      where.push(Prisma.sql`action = ANY(${view.actions}::text[])`);
    const severities = q.severity?.length ? q.severity : view?.severities;
    if (severities?.length)
      where.push(Prisma.sql`severity::text = ANY(${severities}::text[])`);
    if (q.outcome?.length)
      where.push(Prisma.sql`outcome::text = ANY(${q.outcome}::text[])`);
    if (q.actorId) where.push(Prisma.sql`"actorId" = ${q.actorId}`);
    if (q.entityType) where.push(Prisma.sql`"entityType" = ${q.entityType}`);
    if (q.entityId) where.push(Prisma.sql`"entityId" = ${q.entityId}`);
    if (q.q?.trim()) {
      const ts = toTsQuery(q.q);
      const like = `%${q.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      where.push(
        ts
          ? Prisma.sql`(search @@ to_tsquery('simple', ${ts}) OR "entityLabel" ILIKE ${like})`
          : Prisma.sql`"entityLabel" ILIKE ${like}`,
      );
    }
    // A successful request-level row is hidden when the same request also
    // wrote a readable entry (that sentence says it better); it still shows
    // under "related" and with ?requests=true. Requests that wrote nothing
    // else stay visible, so no action is ever invisible.
    if (!q.requests && !q.entityId) {
      where.push(Prisma.sql`NOT (
        audit_log."statusCode" IS NOT NULL
        AND audit_log.outcome = 'SUCCESS'::"AuditOutcome"
        AND EXISTS (
          SELECT 1 FROM audit_log d
          WHERE d."restaurantId" = audit_log."restaurantId"
            AND d."requestId" = audit_log."requestId"
            AND d."statusCode" IS NULL
        )
      )`);
    }
    return where;
  }
}
