import { Injectable } from '@nestjs/common';
import { OrderStatus as DbOrderStatus } from '@prisma/client';
import { BoardSnapshot, ErrorCode } from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { localDate, zonedDayStart } from '../reports/local-date';

const PREPARING = [
  DbOrderStatus.PLACED,
  DbOrderStatus.ACCEPTED,
  DbOrderStatus.PREPARING,
];
/** A screen shows a sensible number of tokens; the oldest drop off first. */
const MAX_TOKENS = 60;

/**
 * The customer-facing pickup screen. Public by design — it hangs on a wall —
 * so it says nothing but token numbers: no names, items or amounts.
 */
@Injectable()
export class PosBoardService {
  constructor(private readonly prisma: PrismaService) {}

  async snapshot(displayToken: string): Promise<BoardSnapshot> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { displayToken },
      select: { id: true, name: true, timezone: true, isActive: true },
    });
    if (!restaurant?.isActive) {
      throw AppException.notFound(
        ErrorCode.NOT_FOUND,
        'This screen link is no longer valid. Open the current link from Business & POS settings.',
      );
    }
    // Tokens restart every day, so only today's are meaningful.
    const since = zonedDayStart(
      localDate(restaurant.timezone),
      restaurant.timezone,
    );
    const orders = await this.prisma.order.findMany({
      where: {
        restaurantId: restaurant.id,
        tableId: null,
        pickupToken: { not: null },
        createdAt: { gte: since },
        status: { in: [...PREPARING, DbOrderStatus.READY] },
      },
      select: { pickupToken: true, status: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_TOKENS,
    });
    const tokens = (ready: boolean) =>
      orders
        .filter((o) => (o.status === DbOrderStatus.READY) === ready)
        .map((o) => o.pickupToken!)
        .sort((a, b) => a - b);
    return {
      restaurantName: restaurant.name,
      preparing: tokens(false),
      ready: tokens(true),
      serverTime: new Date().toISOString(),
    };
  }
}
