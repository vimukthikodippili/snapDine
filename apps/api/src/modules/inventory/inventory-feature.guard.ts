import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ErrorCode, JwtPayload } from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';

const TTL_MS = 15_000;

/**
 * Inventory is a plan feature (SubscriptionPlan.inventoryEnabled, Module 9).
 * Every /admin/inventory and /kitchen/stock route is behind this guard; a
 * restaurant whose plan lacks it gets 403 PLAN_UPGRADE_REQUIRED and the UI
 * shows an upgrade prompt. Cached briefly per restaurant.
 */
@Injectable()
export class InventoryFeatureGuard implements CanActivate {
  private readonly cache = new Map<
    string,
    { enabled: boolean; expiresAt: number }
  >();

  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest().user as
      JwtPayload | undefined;
    if (!user?.restaurantId) return true; // tenant check happens in @CurrentTenant
    if (!(await this.enabled(user.restaurantId))) {
      throw AppException.forbidden(
        ErrorCode.PLAN_UPGRADE_REQUIRED,
        user.isOwner
          ? 'Inventory isn’t included in your plan. Upgrade from Billing to track stock and get low-stock alerts.'
          : 'Inventory isn’t included in this restaurant’s plan. Ask the owner to upgrade.',
      );
    }
    return true;
  }

  private async enabled(restaurantId: string): Promise<boolean> {
    const hit = this.cache.get(restaurantId);
    if (hit && hit.expiresAt > Date.now()) return hit.enabled;
    const r = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { subscriptionPlan: { select: { inventoryEnabled: true } } },
    });
    const enabled = r?.subscriptionPlan?.inventoryEnabled ?? false;
    this.cache.set(restaurantId, { enabled, expiresAt: Date.now() + TTL_MS });
    return enabled;
  }

  /** Tests / plan changes. */
  invalidate(restaurantId?: string) {
    if (restaurantId) this.cache.delete(restaurantId);
    else this.cache.clear();
  }
}
