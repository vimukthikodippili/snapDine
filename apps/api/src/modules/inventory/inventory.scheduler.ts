import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { StockLevel, UNIT_LABEL, InventoryUnit } from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { escapeHtml } from './inventory-alerts.service';
import { trimQty } from './shopping-list';

const DEFAULT_CLOSE = '23:00';

/** Wall-clock parts of `now` in a restaurant's IANA timezone. */
export function localParts(now: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
    parts.weekday!,
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    dayOfWeek: weekday,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return Math.min(24 * 60, (h ?? 0) * 60 + (m ?? 0));
};

/**
 * Is today's digest due? Once per local calendar day, at closing time.
 * Closed days get none. A closing time past midnight (closes ≤ opens) is
 * treated as 23:59 so the digest still lands on the trading day.
 */
export function digestDue(
  now: Date,
  timeZone: string,
  hours: Array<{
    dayOfWeek: number;
    opensAt: string;
    closesAt: string;
    isClosed: boolean;
  }>,
  lastDigestAt: Date | null,
): boolean {
  const today = localParts(now, timeZone);
  const day = hours.find((h) => h.dayOfWeek === today.dayOfWeek);
  if (day?.isClosed) return false;
  let close = toMinutes(day?.closesAt ?? DEFAULT_CLOSE);
  if (day && close <= toMinutes(day.opensAt)) close = 23 * 60 + 59;
  if (today.minutes < Math.min(close, 23 * 60 + 59)) return false;
  return (
    !lastDigestAt || localParts(lastDigestAt, timeZone).date !== today.date
  );
}

/**
 * End-of-day digest: every item at or below its reorder level, emailed to
 * owner/managers who keep "daily digest" on. Claimed per restaurant with a
 * conditional update, so several API instances never send it twice.
 */
@Injectable()
export class InventoryScheduler {
  private readonly logger = new Logger(InventoryScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('0 */15 * * * *', { name: 'inventory-digest' })
  async tick(): Promise<void> {
    try {
      await this.sendDueDigests(new Date());
    } catch (err) {
      this.logger.error({ err }, 'Daily stock digest failed');
    }
  }

  async sendDueDigests(now: Date): Promise<number> {
    const restaurants = await this.prisma.restaurant.findMany({
      where: {
        isActive: true,
        billingStatus: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] },
        subscriptionPlan: { inventoryEnabled: true },
        inventoryItems: { some: { isActive: true } },
      },
      select: {
        id: true,
        name: true,
        timezone: true,
        lastStockDigestAt: true,
        openingHours: true,
      },
    });
    let sent = 0;
    for (const r of restaurants) {
      if (!digestDue(now, r.timezone, r.openingHours, r.lastStockDigestAt))
        continue;
      const claim = await this.prisma.restaurant.updateMany({
        where: { id: r.id, lastStockDigestAt: r.lastStockDigestAt },
        data: { lastStockDigestAt: now },
      });
      if (!claim.count) continue; // another instance took it
      const low = await this.prisma.inventoryItem.findMany({
        where: {
          restaurantId: r.id,
          isActive: true,
          level: { not: StockLevel.IN_STOCK },
        },
        orderBy: [{ level: 'desc' }, { name: 'asc' }],
        select: { name: true, currentQty: true, unit: true, level: true },
      });
      if (!low.length) continue;
      const lines = low.map(
        (i) =>
          `${LEVEL_WORD[i.level as StockLevel]} — ${i.name}: ${trimQty(i.currentQty.toFixed(3))} ${UNIT_LABEL[i.unit as InventoryUnit]}`,
      );
      const admins = await this.notifications.admins(this.prisma, r.id);
      for (const admin of admins) {
        if (admin.notificationPrefs && !admin.notificationPrefs.dailyDigest)
          continue;
        await this.mail.send({
          to: admin.email,
          subject: `${low.length} item${low.length === 1 ? '' : 's'} running low — ${r.name}`,
          text: `End-of-day stock check for ${r.name}:\n\n${lines.join('\n')}\n\nOpen SnapDine → Inventory → Shopping list to reorder.`,
          html: `<p>End-of-day stock check for <b>${escapeHtml(r.name)}</b>:</p><p>${lines.map(escapeHtml).join('<br>')}</p><p>Open SnapDine → <b>Inventory → Shopping list</b> to reorder.</p>`,
        });
      }
      sent += 1;
    }
    return sent;
  }
}

const LEVEL_WORD: Record<StockLevel, string> = {
  [StockLevel.OUT]: 'OUT',
  [StockLevel.CRITICAL]: 'Critical',
  [StockLevel.LOW]: 'Low',
  [StockLevel.IN_STOCK]: 'OK',
};
