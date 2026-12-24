import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import {
  AuditActorType,
  AuditCategory,
  AuditSeverity,
  GuestJwtPayload,
  JwtPayload,
  UserRole,
} from '@snapdine/types';
import type { Request } from 'express';
import { ClsService, ClsStore } from 'nestjs-cls';

// Everything the trail needs to know about "this request" (or job), carried
// through async calls with AsyncLocalStorage (nestjs-cls). The middleware in
// audit.module.ts opens one per HTTP request; runAsSystem/runAsWebhook open
// one for jobs and provider callbacks.

export interface AuditActor {
  type: AuditActorType;
  id: string | null;
  /** Role snapshot: OWNER, MANAGER, WAITER, KITCHEN, CASHIER, SUPER_ADMIN, … */
  role: string | null;
  /** Set for SYSTEM ("billing scheduler") and WEBHOOK ("razorpay") actors. */
  name?: string | null;
}

/** Route metadata, stashed by AuditRouteGuard before any other guard runs. */
export interface AuditRouteMeta {
  controller: string;
  handler: string;
  options: AuditOptions | null;
  read: boolean;
  skip: boolean;
}

export interface AuditOptions {
  category?: AuditCategory;
  action?: string;
  entity?: string;
  /** Route param holding the entity id (default "id"). */
  entityParam?: string;
  severity?: AuditSeverity;
}

/** A row written inside a caller's transaction, announced once it commits. */
export interface PendingAudit {
  id: string;
  restaurantId: string;
  category: AuditCategory;
  severity: AuditSeverity;
  occurredAt: Date;
}

export interface AuditStore extends ClsStore {
  requestId: string;
  startedAt: number;
  ip: string | null;
  userAgent: string | null;
  deviceId: string | null;
  req: Request | null;
  actorOverride: AuditActor | null;
  /** For routes acting on a restaurant other than the caller's (support). */
  restaurantOverride: string | null;
  route: AuditRouteMeta | null;
  errorCode: string | null;
  pending: PendingAudit[];
}

const SAFE_ID = /^[A-Za-z0-9._-]{8,128}$/;
export const DEVICE_ID_HEADER = 'x-device-id';

/** Same rule as the logger's genReqId: reuse a safe incoming id, else mint one. */
export function resolveRequestId(req: Request & { id?: unknown }): string {
  if (typeof req.id === 'string' && req.id) return req.id;
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && SAFE_ID.test(incoming)
      ? incoming
      : randomUUID();
  req.id = id;
  return id;
}

export function clientIp(req: Request): string | null {
  // configure-app sets "trust proxy" where needed; Express then resolves req.ip.
  return (
    (req.ip ?? req.socket?.remoteAddress ?? null)?.replace(/^::ffff:/, '') ??
    null
  );
}

export function staffRoleLabel(
  role: UserRole | string,
  isOwner: boolean,
): string {
  if (role === UserRole.RESTAURANT_ADMIN) return isOwner ? 'OWNER' : 'MANAGER';
  return String(role);
}

export function actorFromUser(user: unknown): AuditActor | null {
  const u = user as (JwtPayload | GuestJwtPayload) | undefined;
  if (!u) return null;
  if (u.typ === 'guest') {
    return {
      type: AuditActorType.CUSTOMER,
      id: u.sessionId,
      role: 'CUSTOMER',
      name: 'Guest',
    };
  }
  if (u.typ === 'staff') {
    return u.role === UserRole.SUPER_ADMIN
      ? { type: AuditActorType.SUPER_ADMIN, id: u.sub, role: 'SUPER_ADMIN' }
      : {
          type: AuditActorType.USER,
          id: u.sub,
          role: staffRoleLabel(u.role, u.isOwner),
        };
  }
  return null;
}

export const freshStore = (
  over: Partial<AuditStore> = {},
): Partial<AuditStore> => ({
  requestId: randomUUID(),
  startedAt: Date.now(),
  ip: null,
  userAgent: null,
  deviceId: null,
  req: null,
  actorOverride: null,
  restaurantOverride: null,
  route: null,
  errorCode: null,
  pending: [],
  ...over,
});

@Injectable()
export class AuditContext {
  // Untyped on purpose: nestjs-cls's typed store recurses too deeply for tsc.
  constructor(private readonly cls: ClsService) {}

  get active(): boolean {
    return this.cls.isActive();
  }

  get<K extends keyof AuditStore>(key: K): AuditStore[K] | undefined {
    return this.active
      ? (this.cls.get<AuditStore[K]>(key as string) as AuditStore[K])
      : undefined;
  }

  set<K extends keyof AuditStore>(key: K, value: AuditStore[K]): void {
    if (this.active) this.cls.set(key as string, value);
  }

  requestId(): string {
    return this.get('requestId') ?? `job-${randomUUID()}`;
  }

  /** Explicit override (jobs, webhooks, support) → the signed-in user → SYSTEM. */
  actor(): AuditActor {
    return (
      this.get('actorOverride') ??
      actorFromUser(this.get('req')?.user) ?? {
        type: AuditActorType.SYSTEM,
        id: null,
        role: 'SYSTEM',
        name: 'System',
      }
    );
  }

  restaurantId(): string | null {
    const override = this.get('restaurantOverride');
    if (override) return override;
    const user = this.get('req')?.user as
      { restaurantId?: string | null } | undefined;
    return user?.restaurantId ?? null;
  }

  request() {
    const req = this.get('req');
    return {
      requestId: this.requestId(),
      ip: this.get('ip') ?? null,
      userAgent: this.get('userAgent') ?? null,
      deviceId: this.get('deviceId') ?? null,
      method: req?.method ?? null,
      route: req ? routeTemplate(req) : null,
    };
  }

  /** Writes made by a job: a SYSTEM actor and its own request id. */
  runAsSystem<T>(
    name: string,
    fn: () => Promise<T>,
    restaurantId?: string,
  ): Promise<T> {
    return this.runWith(
      freshStore({
        requestId: `sys-${randomUUID()}`,
        actorOverride: {
          type: AuditActorType.SYSTEM,
          id: null,
          role: 'SYSTEM',
          name,
        },
        restaurantOverride: restaurantId ?? null,
      }),
      fn,
    );
  }

  /** A payment provider calling back: WEBHOOK actor named after it. */
  asWebhook(provider: string): void {
    this.set('actorOverride', {
      type: AuditActorType.WEBHOOK,
      id: null,
      role: 'WEBHOOK',
      name: provider,
    });
  }

  /** Inside the current request, act as `actor` (e.g. a manager's PIN approval). */
  actAs(actor: AuditActor | null): void {
    this.set('actorOverride', actor);
  }

  forRestaurant(restaurantId: string): void {
    this.set('restaurantOverride', restaurantId);
  }

  private runWith<T>(
    store: Partial<AuditStore>,
    fn: () => Promise<T>,
  ): Promise<T> {
    return this.cls.run(async () => {
      for (const [k, v] of Object.entries(store)) this.cls.set(k, v);
      return fn();
    });
  }
}

/** "/api/v1/admin/menu/items/:id" → "/admin/menu/items/:id" (never raw ids or QR tokens). */
export function routeTemplate(req: Request): string {
  const path = req.route?.path as string | undefined;
  const full = path
    ? `${req.baseUrl ?? ''}${path}`
    : (req.originalUrl ?? req.url ?? '').split('?')[0]!;
  return full.replace(/^\/api\/v\d+/, '') || '/';
}
