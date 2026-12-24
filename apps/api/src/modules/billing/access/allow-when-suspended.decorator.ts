import { SetMetadata } from '@nestjs/common';

export const ALLOW_WHEN_SUSPENDED_KEY = 'allowWhenSuspended';

/**
 * Routes staff of a suspended/cancelled restaurant can still use: who am I,
 * sign out, and billing itself (so the owner can pay and get back in).
 */
export const AllowWhenSuspended = () =>
  SetMetadata(ALLOW_WHEN_SUSPENDED_KEY, true);
