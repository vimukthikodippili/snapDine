import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ErrorCode,
  NotificationKind,
  NotificationList,
  NotificationPreferences,
  NotificationView,
  StockNotificationPayload,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';

const LIST_LIMIT = 30;

type NotificationRow = Prisma.NotificationGetPayload<object>;

export function toNotificationView(n: NotificationRow): NotificationView {
  return {
    id: n.id,
    kind: n.kind as NotificationKind,
    payload: n.payload as unknown as StockNotificationPayload,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}

/**
 * The staff bell (Module 10). Rows are per user, so "read" is personal;
 * every query is scoped to the caller's own rows within their restaurant.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Owner + managers of the restaurant (active admins). */
  admins(db: Prisma.TransactionClient | PrismaService, restaurantId: string) {
    return db.user.findMany({
      where: { restaurantId, role: UserRole.RESTAURANT_ADMIN, isActive: true },
      select: {
        id: true,
        email: true,
        firstName: true,
        notificationPrefs: true,
      },
    });
  }

  /** One row per admin, inside the caller's transaction. */
  async notifyAdmins(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    kind: NotificationKind,
    payload: StockNotificationPayload,
  ): Promise<Array<{ userId: string; notification: NotificationView }>> {
    const admins = await this.admins(tx, restaurantId);
    const out: Array<{ userId: string; notification: NotificationView }> = [];
    for (const admin of admins) {
      const row = await tx.notification.create({
        data: {
          restaurantId,
          userId: admin.id,
          kind,
          payload: payload as unknown as Prisma.InputJsonValue,
        },
      });
      out.push({ userId: admin.id, notification: toNotificationView(row) });
    }
    return out;
  }

  async list(
    userId: string,
    restaurantId: string,
    unreadOnly = false,
  ): Promise<NotificationList> {
    const where = { userId, restaurantId };
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where: unreadOnly ? { ...where, readAt: null } : where,
        orderBy: { createdAt: 'desc' },
        take: LIST_LIMIT,
      }),
      this.prisma.notification.count({ where: { ...where, readAt: null } }),
    ]);
    return { items: items.map(toNotificationView), unread };
  }

  async markRead(userId: string, restaurantId: string, id: string) {
    const { count } = await this.prisma.notification.updateMany({
      where: { id, userId, restaurantId },
      data: { readAt: new Date() },
    });
    if (!count) {
      throw AppException.notFound(
        ErrorCode.NOTIFICATION_NOT_FOUND,
        'That notification no longer exists.',
      );
    }
    return this.list(userId, restaurantId);
  }

  async markAllRead(userId: string, restaurantId: string) {
    await this.prisma.notification.updateMany({
      where: { userId, restaurantId, readAt: null },
      data: { readAt: new Date() },
    });
    return this.list(userId, restaurantId);
  }

  async preferences(userId: string): Promise<NotificationPreferences> {
    const p = await this.prisma.notificationPreference.findUnique({
      where: { userId },
    });
    return {
      emailStockAlerts: p?.emailStockAlerts ?? true,
      dailyDigest: p?.dailyDigest ?? true,
    };
  }

  async updatePreferences(
    userId: string,
    patch: Partial<NotificationPreferences>,
  ): Promise<NotificationPreferences> {
    await this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...patch },
      update: patch,
    });
    return this.preferences(userId);
  }
}
