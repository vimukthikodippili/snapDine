import { AsyncResource } from 'async_hooks';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ClsService } from 'nestjs-cls';
import {
  AuditStore,
  clientIp,
  DEVICE_ID_HEADER,
  freshStore,
  resolveRequestId,
} from './audit-context';
import { AuditRequestLogger } from './audit-request.logger';

const SAFE_DEVICE = /^[A-Za-z0-9._-]{8,64}$/;

// Opens the audit context for every HTTP request and writes the
// request-level entry once the response has been sent.
@Injectable()
export class AuditContextMiddleware implements NestMiddleware {
  constructor(
    private readonly cls: ClsService,
    private readonly requests: AuditRequestLogger,
  ) {}

  /** The whole store (nestjs-cls's typed get() recurses too deeply here). */
  private store(): AuditStore {
    return (this.cls as unknown as { get(): AuditStore }).get();
  }

  use(req: Request, res: Response, next: NextFunction): void {
    this.cls.run(() => {
      const device = req.headers[DEVICE_ID_HEADER];
      const store = freshStore({
        requestId: resolveRequestId(req as Request & { id?: unknown }),
        startedAt: Date.now(),
        ip: clientIp(req),
        userAgent:
          typeof req.headers['user-agent'] === 'string'
            ? req.headers['user-agent']
            : null,
        deviceId:
          typeof device === 'string' && SAFE_DEVICE.test(device)
            ? device
            : null,
        req,
      });
      for (const [k, v] of Object.entries(store)) this.cls.set(k, v);
      // Same id the logger uses; clients get it for support tickets.
      if (!res.headersSent) res.setHeader('x-request-id', store.requestId!);

      // 'finish' fires from the socket's context; bind the listener to this
      // request's context so the logger sees the right store.
      res.on(
        'finish',
        AsyncResource.bind(() => {
          void this.requests.finish(this.store(), req, res);
        }),
      );
      next();
    });
  }
}
