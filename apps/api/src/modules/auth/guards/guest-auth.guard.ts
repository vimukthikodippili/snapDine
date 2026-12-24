import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { GuestJwtPayload } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { BillingAccessService } from '../../billing/access/billing-access.service';
import { toAuthException } from './auth-error.util';

// Customer guest-session tokens minted after a valid QR scan, validated by
// GuestJwtStrategy (passport strategy name 'guest-jwt'). Applied via the
// @GuestRoute() decorator, never directly.
//
// Module 9: a valid token is not enough — if the restaurant has since been
// suspended, diners mid-visit get the same neutral RESTAURANT_UNAVAILABLE as
// a fresh scan (the global SubscriptionGuard runs before this guard, so it
// can't see guest users).
@Injectable()
export class GuestAuthGuard extends AuthGuard('guest-jwt') {
  constructor(private readonly access: BillingAccessService) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const ok = (await super.canActivate(context)) as boolean;
    if (!ok) return false;
    const guest = context.switchToHttp().getRequest().user as
      GuestJwtPayload | undefined;
    if (guest?.restaurantId)
      await this.access.assertGuestAccess(guest.restaurantId);
    return true;
  }

  handleRequest<TUser>(err: unknown, user: TUser, info: unknown): TUser {
    if (err instanceof AppException) throw err;
    if (err || !user) throw toAuthException(info, 'guest');
    return user;
  }
}
