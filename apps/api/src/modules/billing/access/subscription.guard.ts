import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { JwtPayload } from '@snapdine/types';
import {
  IS_GUEST_ROUTE_KEY,
  IS_PUBLIC_KEY,
} from '../../auth/decorators/public.decorator';
import { ALLOW_WHEN_SUSPENDED_KEY } from './allow-when-suspended.decorator';
import { BillingAccessService } from './billing-access.service';

/**
 * Global, after authentication and roles: staff (admin, waiter, kitchen) of
 * a SUSPENDED or CANCELLED restaurant get 403 SUBSCRIPTION_INACTIVE. Super
 * admins have no tenant and pass. The backend alone decides — the web app
 * only mirrors the result (lock screen).
 *
 * Guest routes authenticate in a route-level guard that runs after this one,
 * so diners are checked in GuestAuthGuard (neutral RESTAURANT_UNAVAILABLE);
 * public QR scan / menu routes check in their services.
 */
@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: BillingAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const skip = [
      IS_PUBLIC_KEY,
      IS_GUEST_ROUTE_KEY,
      ALLOW_WHEN_SUSPENDED_KEY,
    ].some((key) => this.reflector.getAllAndOverride<boolean>(key, targets));
    if (skip) return true;

    const user = context.switchToHttp().getRequest().user as
      JwtPayload | undefined;
    if (!user || user.typ !== 'staff' || !user.restaurantId) return true;
    await this.access.assertStaffAccess(user);
    return true;
  }
}
