import { Injectable, Logger } from '@nestjs/common';
import { AuditCategory, AuditOutcome, AuditSeverity } from '@snapdine/types';
import type { Request, Response } from 'express';
import { redactUrl } from '../../common/logging/logger.config';
import { PrismaService } from '../../prisma/prisma.service';
import { actorFromUser, AuditStore, routeTemplate } from './audit-context';
import { AuditService } from './audit.service';
import { redactForStorage } from './lib/redact';
import {
  categoryForRoute,
  fallbackAction,
  isIgnoredRoute,
} from './lib/route-category';
import { AUDIT_TEMPLATES, summarize } from './lib/summaries';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const EXTRA_READS_TTL_MS = 60_000;

// The request-level entry: route, status, duration and outcome of every
// state-changing request (and of sensitive reads), written after the
// response has gone out — success, validation failure, 403 or crash alike.
@Injectable()
export class AuditRequestLogger {
  private readonly logger = new Logger('AuditRequestLogger');
  private readonly extraReads = new Map<
    string,
    { routes: string[]; at: number }
  >();

  constructor(
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  /** Runs inside the request's audit context (bound by the middleware). */
  async finish(store: AuditStore, req: Request, res: Response): Promise<void> {
    try {
      await this.audit.flushPending();
      if (await this.shouldLog(store, req)) await this.write(store, req, res);
    } catch (error) {
      this.logger.error({ err: error }, 'request audit entry failed');
    }
  }

  private async shouldLog(store: AuditStore, req: Request): Promise<boolean> {
    const route = routeTemplate(req);
    if (isIgnoredRoute(route) || store.route?.skip) return false;
    if (req.method === 'OPTIONS' || req.method === 'HEAD') return false;
    if (WRITE_METHODS.has(req.method)) return true;
    // Background refreshes and further pages aren't new looks at the log.
    if (store.route?.read)
      return (
        req.query?.live !== 'true' &&
        req.query?.live !== '1' &&
        !req.query?.cursor
      );
    // Reads the owner asked to log.
    const rid = this.audit.ctx.restaurantId();
    return (
      !!rid &&
      (await this.extraLoggedReads(rid)).some(
        (p) => route === p || route.startsWith(`${p}/`),
      )
    );
  }

  private async write(
    store: AuditStore,
    req: Request,
    res: Response,
  ): Promise<void> {
    const actor = store.actorOverride ?? actorFromUser(req.user);
    // Anonymous traffic (failed sign-ins, public pages) has no restaurant to
    // log into; services record what matters (e.g. auth.login_failed).
    if (!actor) return;
    const status = res.statusCode;
    // Set by AllExceptionsFilter on error responses.
    const errorCode =
      (res.locals?.errorCode as string | undefined) ?? store.errorCode ?? null;
    const outcome =
      status < 400
        ? AuditOutcome.SUCCESS
        : status === 401 || status === 403
          ? AuditOutcome.DENIED
          : AuditOutcome.FAILED;
    const route = redactUrl(routeTemplate(req));
    const meta = store.route;
    const options = meta?.options ?? null;
    const action =
      options?.action ??
      (meta ? fallbackAction(meta.controller, meta.handler) : 'http.request');
    const category = options?.category ?? categoryForRoute(route);
    const param = options?.entity
      ? req.params?.[options.entityParam ?? 'id']
      : undefined;
    const entityId = typeof param === 'string' ? param : null;

    const body =
      WRITE_METHODS.has(req.method) && !route.includes('/webhooks')
        ? redactForStorage(req.body)
        : null;
    const severity =
      outcome === AuditOutcome.DENIED
        ? AuditSeverity.WARNING
        : outcome === AuditOutcome.FAILED
          ? status >= 500
            ? AuditSeverity.WARNING
            : AuditSeverity.INFO
          : (options?.severity ?? AuditSeverity.INFO);

    const actorName =
      actor.name ??
      (actor.id && actor.type !== 'CUSTOMER'
        ? await this.audit.nameOf(actor.id)
        : null);
    const who =
      actorName ?? (actor.type === 'CUSTOMER' ? 'A guest' : 'Someone');
    const what = `${req.method} ${route}`;
    const summary =
      outcome === AuditOutcome.DENIED
        ? `${who} was refused: ${what} (${status}${errorCode ? ` ${errorCode}` : ''})`
        : outcome === AuditOutcome.FAILED
          ? `${who}'s request failed: ${what} (${status}${errorCode ? ` ${errorCode}` : ''})`
          : AUDIT_TEMPLATES[action]
            ? summarize(action, { actor: who })
            : `${who} · ${what}`;

    await this.audit.record({
      category:
        outcome === AuditOutcome.DENIED && category === AuditCategory.SYSTEM
          ? AuditCategory.SECURITY
          : category,
      action,
      severity,
      outcome,
      actor: { ...actor, name: actorName },
      entity: options?.entity ? { type: options.entity, id: entityId } : null,
      summary,
      metadata: {
        kind: 'request',
        ...(errorCode ? { errorCode } : {}),
        ...(body?.value !== undefined &&
        body.value !== null &&
        !isEmpty(body.value)
          ? { body: body.value }
          : {}),
        ...(body?.truncated ? { truncated: true } : {}),
        ...(Object.keys(req.query ?? {}).length ? { query: req.query } : {}),
      },
      request: {
        method: req.method,
        route,
        statusCode: status,
        durationMs: Math.max(0, Date.now() - store.startedAt),
      },
    });
  }

  private async extraLoggedReads(restaurantId: string): Promise<string[]> {
    const hit = this.extraReads.get(restaurantId);
    if (hit && Date.now() - hit.at < EXTRA_READS_TTL_MS) return hit.routes;
    const settings = await this.prisma.auditSettings.findUnique({
      where: { restaurantId },
      select: { extraLoggedReads: true },
    });
    const routes = settings?.extraLoggedReads ?? [];
    this.extraReads.set(restaurantId, { routes, at: Date.now() });
    return routes;
  }

  /** Called when the owner edits the list, so it applies at once. */
  forgetExtraReads(restaurantId: string): void {
    this.extraReads.delete(restaurantId);
  }
}

const isEmpty = (v: unknown) =>
  typeof v === 'object' && v !== null && Object.keys(v).length === 0;
