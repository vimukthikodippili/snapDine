import { Injectable } from '@nestjs/common';
import { OrderStatus as DbOrderStatus } from '@prisma/client';
import {
  ErrorCode,
  GuestJwtPayload,
  ReviewRequest,
  ReviewState,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

const SERVED: DbOrderStatus[] = [DbOrderStatus.SERVED, DbOrderStatus.BILLED];

const clean = (text?: string) => text?.trim() || null;

export interface AdminReview {
  id: string;
  rating: number;
  comment: string | null;
  tableLabel: string | null;
  createdAt: string;
  dishes: Array<{ name: string; rating: number; comment: string | null }>;
}

// Guest reviews (Module 6): one per phone per visit, only once that phone's
// food has actually been served, and dish ratings only for dishes it was
// served — so ratings come from people who ate the food.
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async state(guest: GuestJwtPayload): Promise<ReviewState> {
    const [existing, served] = await Promise.all([
      this.prisma.review.findUnique({
        where: {
          restaurantId_seatingId_guestSessionId: {
            restaurantId: guest.restaurantId,
            seatingId: guest.seatingId,
            guestSessionId: guest.sessionId,
          },
        },
        select: { id: true },
      }),
      this.servedDishes(guest),
    ]);
    return {
      submitted: !!existing,
      reviewable: served.orderIds.length > 0,
      dishes: served.dishes,
    };
  }

  async submit(
    guest: GuestJwtPayload,
    dto: ReviewRequest,
  ): Promise<ReviewState> {
    const served = await this.servedDishes(guest);
    if (!served.orderIds.length) {
      throw AppException.conflict(
        ErrorCode.REVIEW_NOT_ALLOWED,
        'You can leave a review once your food has been served.',
      );
    }
    const allowed = new Set(served.dishes.map((d) => d.menuItemId));
    const dishes = dto.dishes ?? [];
    const strangers = dishes.filter((d) => !allowed.has(d.menuItemId));
    if (strangers.length) {
      throw AppException.unprocessable(
        ErrorCode.ORDER_ITEM_MISMATCH,
        'You can only rate dishes you were served.',
        strangers.map((d) => ({
          field: 'dishes',
          menuItemId: d.menuItemId,
          message: 'Not served to you',
        })),
      );
    }
    // The same dish rated twice in one submit: keep the last.
    const unique = [...new Map(dishes.map((d) => [d.menuItemId, d])).values()];

    try {
      await this.prisma.review.create({
        data: {
          restaurantId: guest.restaurantId,
          orderId: served.orderIds[0],
          seatingId: guest.seatingId,
          guestSessionId: guest.sessionId,
          rating: dto.rating,
          comment: clean(dto.comment),
          dishes: {
            create: unique.map((d) => ({
              menuItemId: d.menuItemId,
              rating: d.rating,
              comment: clean(d.comment),
            })),
          },
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw AppException.conflict(
          ErrorCode.REVIEW_ALREADY_SUBMITTED,
          'You’ve already reviewed this visit — thank you!',
        );
      }
      throw error;
    }
    return { submitted: true, reviewable: true, dishes: served.dishes };
  }

  /** Admin dashboard: the latest reviews, newest first. */
  async recent(restaurantId: string, limit = 5): Promise<AdminReview[]> {
    const rows = await this.prisma.review.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 20),
      select: {
        id: true,
        rating: true,
        comment: true,
        createdAt: true,
        order: { select: { table: { select: { label: true } } } },
        dishes: {
          select: {
            rating: true,
            comment: true,
            menuItem: { select: { name: true } },
          },
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      tableLabel: r.order?.table?.label ?? null,
      createdAt: r.createdAt.toISOString(),
      dishes: r.dishes.map((d) => ({
        name: d.menuItem.name,
        rating: d.rating,
        comment: d.comment,
      })),
    }));
  }

  /** Orders of mine that reached the table this visit, and their dishes. */
  private async servedDishes(guest: GuestJwtPayload) {
    const orders = await this.prisma.order.findMany({
      where: {
        restaurantId: guest.restaurantId,
        tableId: guest.tableId,
        seatingId: guest.seatingId,
        guestSessionId: guest.sessionId,
        status: { in: SERVED },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        items: {
          select: {
            menuItemId: true,
            menuItem: { select: { name: true, photoKey: true } },
          },
        },
      },
    });
    const dishes = new Map<
      string,
      { menuItemId: string; name: string; photoUrl: string | null }
    >();
    for (const item of orders.flatMap((o) => o.items)) {
      dishes.set(item.menuItemId, {
        menuItemId: item.menuItemId,
        name: item.menuItem.name,
        photoUrl: this.storage.publicUrl(item.menuItem.photoKey),
      });
    }
    return { orderIds: orders.map((o) => o.id), dishes: [...dishes.values()] };
  }
}
