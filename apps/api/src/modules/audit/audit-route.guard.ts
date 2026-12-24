import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuditContext, type AuditOptions } from './audit-context';
import {
  AUDIT_OPTIONS_KEY,
  AUDIT_READ_KEY,
  AUDIT_SKIP_KEY,
} from './audit.decorators';

// Registered as the FIRST global guard. It never refuses anything: it only
// records which handler the request reached (and its @Audit options) so the
// request-level entry can be named — even when a later guard (auth, roles,
// subscription) rejects the request, which an interceptor would never see.
@Injectable()
export class AuditRouteGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly ctx: AuditContext,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    this.ctx.set('route', {
      controller: context.getClass().name,
      handler: context.getHandler().name,
      options:
        this.reflector.getAllAndOverride<AuditOptions>(
          AUDIT_OPTIONS_KEY,
          targets,
        ) ?? null,
      read:
        this.reflector.getAllAndOverride<boolean>(AUDIT_READ_KEY, targets) ??
        false,
      skip:
        this.reflector.getAllAndOverride<boolean>(AUDIT_SKIP_KEY, targets) ??
        false,
    });
    return true;
  }
}
