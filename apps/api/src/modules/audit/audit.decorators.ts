import { SetMetadata } from '@nestjs/common';
import type { AuditOptions } from './audit-context';

export const AUDIT_OPTIONS_KEY = 'audit:options';
export const AUDIT_READ_KEY = 'audit:read';
export const AUDIT_SKIP_KEY = 'audit:skip';

/**
 * Names the request-level entry of a route (category, action, entity).
 * Without it the action falls back to "{controller}.{handler}".
 */
export const Audit = (options: AuditOptions) =>
  SetMetadata(AUDIT_OPTIONS_KEY, options);

/** A sensitive read that must be logged (exports, reprints, billing, the log itself). */
export const AuditRead =
  (options: AuditOptions = {}) =>
  (target: object, key?: string | symbol, descriptor?: PropertyDescriptor) => {
    SetMetadata(AUDIT_READ_KEY, true)(target, key!, descriptor!);
    SetMetadata(AUDIT_OPTIONS_KEY, options)(target, key!, descriptor!);
  };

/** No request-level entry (heartbeats, high-volume device calls). Data-change entries still apply. */
export const NoAudit = () => SetMetadata(AUDIT_SKIP_KEY, true);
