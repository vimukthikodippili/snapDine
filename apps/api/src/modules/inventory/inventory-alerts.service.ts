import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  InventoryUnit,
  NotificationKind,
  STOCK_LEVEL_SEVERITY,
  StockAlertStatus,
  StockLevel,
  StockNotificationPayload,
  UNIT_LABEL,
} from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EventsService } from '../realtime/events.service';
import { InventoryMenuSyncService } from './inventory-menu-sync.service';
import { fmtQty, isWorse, levelFor } from './stock-math';
import { StockOutbox } from './stock-outbox';

export interface EvaluatedItem {
  id: string;
  restaurantId: string;
  name: string;
  unit: InventoryUnit | string;
  currentQty: Prisma.Decimal;
  reorderLevel: Prisma.Decimal;
  criticalLevel: Prisma.Decimal;
  /** The level stored before this change. */
  level: StockLevel | string;
}

/** Instant email only for the serious levels; LOW waits for the daily digest. */
const EMAIL_LEVELS = new Set<StockLevel>([StockLevel.CRITICAL, StockLevel.OUT]);

/**
 * Threshold evaluation. Runs inside the movement's transaction:
 *  - level got worse → one StockAlert (a partial unique index makes a second
 *    OPEN alert for the same level impossible), bell rows for every
 *    owner/manager, a realtime event and (CRITICAL/OUT) an email;
 *  - level got better → OPEN alerts worse than the new level resolve; back
 *    above the reorder level → everything resolves and `inventory.restocked`.
 */
@Injectable()
export class InventoryAlertsService {
  private readonly logger = new Logger(InventoryAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly menuSync: InventoryMenuSyncService,
    private readonly events: EventsService,
    private readonly mail: MailService,
  ) {}

  async evaluate(
    tx: Prisma.TransactionClient,
    item: EvaluatedItem,
    outbox: StockOutbox,
  ): Promise<StockLevel> {
    const previous = item.level as StockLevel;
    const next = levelFor(
      item.currentQty,
      item.reorderLevel,
      item.criticalLevel,
    );
    if (next !== previous) {
      await tx.inventoryItem.update({
        where: { id: item.id },
        data: { level: next },
      });
    }
    const payload: StockNotificationPayload = {
      itemId: item.id,
      name: item.name,
      level: next,
      currentQty: fmtQty(item.currentQty),
      unit: item.unit as InventoryUnit,
    };
    outbox.changed.set(item.id, {
      restaurantId: item.restaurantId,
      itemId: item.id,
      currentQty: payload.currentQty,
      level: next,
    });
    const at = new Date().toISOString();

    if (isWorse(next, previous)) {
      const { count } = await tx.stockAlert.createMany({
        data: [
          {
            restaurantId: item.restaurantId,
            inventoryItemId: item.id,
            level: next,
          },
        ],
        skipDuplicates: true,
      });
      if (count) {
        const rows = await this.notifications.notifyAdmins(
          tx,
          item.restaurantId,
          NotificationKind.STOCK_LOW,
          payload,
        );
        outbox.notifications.push(...rows);
        outbox.lowStock.push({
          ...payload,
          restaurantId: item.restaurantId,
          previousLevel: previous,
          at,
        });
      }
    } else if (STOCK_LEVEL_SEVERITY[next] < STOCK_LEVEL_SEVERITY[previous]) {
      const worse = Object.values(StockLevel).filter(
        (l) => STOCK_LEVEL_SEVERITY[l] > STOCK_LEVEL_SEVERITY[next],
      );
      await tx.stockAlert.updateMany({
        where: {
          inventoryItemId: item.id,
          status: StockAlertStatus.OPEN,
          level: {
            in:
              next === StockLevel.IN_STOCK ? Object.values(StockLevel) : worse,
          },
        },
        data: { status: StockAlertStatus.RESOLVED, resolvedAt: new Date() },
      });
      if (next === StockLevel.IN_STOCK) {
        outbox.restocked.push({
          ...payload,
          restaurantId: item.restaurantId,
          at,
        });
      }
    }

    // Dishes using it may cross "can we make even one portion?" (auto-86),
    // and their "Only N left" count changes either way.
    await this.menuSync.syncRecipeDishes(
      tx,
      item.restaurantId,
      [item.id],
      outbox,
    );
    return next;
  }

  /** After commit: realtime events, bell pushes, menus, emails. Never throws. */
  async flush(outbox: StockOutbox): Promise<void> {
    if (outbox.isEmpty) return;
    try {
      outbox.changed.forEach((e) => this.events.emitInventoryItemChanged(e));
      outbox.lowStock.forEach((e) => this.events.emitInventoryLowStock(e));
      outbox.restocked.forEach((e) => this.events.emitInventoryRestocked(e));
      outbox.notifications.forEach((n) =>
        this.events.emitNotificationCreated(n),
      );

      const byRestaurant = new Map<string, string[]>();
      outbox.dishes.forEach(({ restaurantId }, id) =>
        byRestaurant.set(restaurantId, [
          ...(byRestaurant.get(restaurantId) ?? []),
          id,
        ]),
      );
      await this.menuSync.announce(byRestaurant);
    } catch (err) {
      this.logger.error({ err }, 'Failed to announce stock changes');
    }
    const serious = outbox.lowStock.filter((e) => EMAIL_LEVELS.has(e.level));
    if (serious.length) void this.emailAlerts(serious);
  }

  private async emailAlerts(events: StockOutbox['lowStock']): Promise<void> {
    try {
      const restaurantId = events[0]!.restaurantId;
      const [restaurant, admins] = await Promise.all([
        this.prisma.restaurant.findUnique({
          where: { id: restaurantId },
          select: { name: true },
        }),
        this.notifications.admins(this.prisma, restaurantId),
      ]);
      const lines = events.map(
        (e) =>
          `${e.level === StockLevel.OUT ? 'OUT' : 'Critical'} — ${e.name}: ${e.currentQty} ${UNIT_LABEL[e.unit]} left`,
      );
      const subject =
        events.length === 1
          ? `${events[0]!.name} is ${events[0]!.level === StockLevel.OUT ? 'out of stock' : 'critically low'} — ${restaurant?.name ?? 'SnapDine'}`
          : `${events.length} items are critically low — ${restaurant?.name ?? 'SnapDine'}`;
      for (const admin of admins) {
        if (
          admin.notificationPrefs &&
          !admin.notificationPrefs.emailStockAlerts
        )
          continue;
        await this.mail.send({
          to: admin.email,
          subject,
          text: `${lines.join('\n')}\n\nOpen SnapDine → Inventory → Shopping list to reorder.`,
          html: `<p>${lines.map(escapeHtml).join('<br>')}</p><p>Open SnapDine → <b>Inventory → Shopping list</b> to reorder.</p>`,
        });
      }
    } catch (err) {
      this.logger.error({ err }, 'Failed to email stock alerts');
    }
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
