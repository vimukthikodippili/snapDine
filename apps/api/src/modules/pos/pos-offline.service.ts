import { HttpException, Injectable, Logger } from '@nestjs/common';
import { OrderStatus as DbOrderStatus } from '@prisma/client';
import {
  ErrorCode,
  OFFLINE_LIMITS,
  OFFLINE_REF_PATTERN,
  PaymentMethod,
  ReceiptBlockView,
  SyncResult,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { OfflineSaleDto, SyncDto, UpsertPosOrderDto } from './dto/pos.dto';
import { PosOrdersService } from './pos-orders.service';
import { PosActor, requireOpenShift } from './pos-support';

const DAY_MS = 86_400_000;
/** Allow a little clock drift on the till before calling a time "the future". */
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * Module 11 (B3): selling while the network is down.
 *
 * Offline, a till can't get official receipt numbers (the tax series must
 * stay gap-free and shared), so it prints a provisional reference from a
 * block reserved for that register while online ("R1-000101"). When the
 * network returns it sends the queued sales here; each one is replayed
 * through the normal draft → pay path with its own idempotency key, so a
 * resend never sells twice. Offline sales are cash only.
 */
@Injectable()
export class PosOfflineService {
  private readonly logger = new Logger(PosOfflineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: PosOrdersService,
  ) {}

  /** Reserves the next block of provisional numbers for the cashier's register. */
  async reserveBlock(
    restaurantId: string,
    actor: PosActor,
    registerId: string,
  ): Promise<ReceiptBlockView> {
    const shift = await requireOpenShift(
      this.prisma,
      restaurantId,
      actor.userId,
    );
    if (shift.registerId !== registerId) {
      throw AppException.forbidden(
        ErrorCode.SHIFT_REQUIRED,
        'Open a shift on this register to reserve offline numbers for it.',
      );
    }
    const register = await this.prisma.register.findFirst({
      where: { id: registerId, restaurantId },
      select: { id: true, code: true },
    });
    if (!register) {
      throw AppException.notFound(
        ErrorCode.REGISTER_NOT_FOUND,
        'That register doesn’t exist.',
      );
    }
    // Two tabs on the same register may race; the unique (register, fromNo)
    // makes the loser retry with the next range.
    for (let attempt = 0; attempt < 5; attempt++) {
      const last = await this.prisma.receiptBlock.aggregate({
        where: { registerId },
        _max: { toNo: true },
      });
      const fromNo = (last._max.toNo ?? 0) + 1;
      const toNo = fromNo + OFFLINE_LIMITS.blockSize - 1;
      try {
        await this.prisma.receiptBlock.create({
          data: { restaurantId, registerId, fromNo, toNo },
        });
        return { registerId, registerCode: register.code, fromNo, toNo };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    throw AppException.conflict(
      ErrorCode.RESOURCE_CONFLICT,
      'Couldn’t reserve offline numbers just now. Try again.',
    );
  }

  /** Replays queued offline sales, one result per sale (one bad sale never blocks the rest). */
  async sync(
    restaurantId: string,
    actor: PosActor,
    dto: SyncDto,
  ): Promise<SyncResult[]> {
    const results: SyncResult[] = [];
    for (const sale of dto.sales) {
      try {
        results.push(await this.one(restaurantId, actor, sale));
      } catch (error) {
        results.push({
          clientId: sale.clientId,
          outcome: 'REJECTED',
          order: null,
          error: this.describe(error),
        });
      }
    }
    return results;
  }

  private async one(
    restaurantId: string,
    actor: PosActor,
    sale: OfflineSaleDto,
  ): Promise<SyncResult> {
    const prior = await this.prisma.order.findFirst({
      where: { restaurantId, payIdempotencyKey: sale.idempotencyKey },
      select: { id: true },
    });
    if (prior) {
      return {
        clientId: sale.clientId,
        outcome: 'DUPLICATE',
        order: await this.orders.get(restaurantId, prior.id),
        error: null,
      };
    }

    if (sale.payments.some((p) => p.method !== PaymentMethod.CASH)) {
      throw AppException.unprocessable(
        ErrorCode.INVALID_TENDER,
        'Only cash can be taken offline — card and UPI need the network to confirm.',
      );
    }
    const soldAt = this.soldAt(sale.soldAt);
    await this.assertRefIsOurs(restaurantId, sale.offlineRef);

    const draft = await this.orders.upsert(
      restaurantId,
      actor,
      {
        orderType: sale.orderType,
        lines: sale.lines,
        discount: sale.discount ?? null,
        discountReason: sale.discountReason ?? null,
      } as UpsertPosOrderDto,
      undefined,
      { offline: true },
    );
    try {
      const paid = await this.orders.pay(
        restaurantId,
        actor,
        draft.id,
        { idempotencyKey: sale.idempotencyKey, payments: sale.payments },
        { offline: { soldAt, offlineRef: sale.offlineRef } },
      );
      if (sale.draftId) await this.dropDraft(restaurantId, actor, sale.draftId);
      return {
        clientId: sale.clientId,
        outcome: paid.replayed ? 'DUPLICATE' : 'SYNCED',
        order: paid.order,
        error: null,
      };
    } catch (error) {
      // Don't leave a half-made draft behind; the till keeps the sale.
      await this.orders
        .void(restaurantId, actor, draft.id, 'Offline sale could not be synced')
        .catch(() => undefined);
      if (isUniqueViolation(error)) {
        throw AppException.conflict(
          ErrorCode.RESOURCE_CONFLICT,
          `Offline number ${sale.offlineRef} was already used by another sale.`,
        );
      }
      throw error;
    }
  }

  /** The online draft the offline sale replaced — still open? Void it (it was sold offline). */
  private async dropDraft(
    restaurantId: string,
    actor: PosActor,
    draftId: string,
  ) {
    const draft = await this.prisma.order.findFirst({
      where: {
        id: draftId,
        restaurantId,
        status: { in: [DbOrderStatus.DRAFT, DbOrderStatus.HELD] },
        paidAt: null,
      },
      select: { id: true },
    });
    if (!draft) return;
    await this.orders
      .void(
        restaurantId,
        actor,
        draft.id,
        'Sold offline — replaced by the synced sale',
      )
      .catch(() => undefined);
  }

  private soldAt(iso: string): Date {
    const at = new Date(iso);
    const now = Date.now();
    if (Number.isNaN(at.getTime())) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'The sale time is missing.',
      );
    }
    if (at.getTime() < now - OFFLINE_LIMITS.maxAgeDays * DAY_MS) {
      throw AppException.unprocessable(
        ErrorCode.VALIDATION_FAILED,
        `This sale is more than ${OFFLINE_LIMITS.maxAgeDays} days old. Ask a manager to enter it by hand.`,
      );
    }
    // A till clock running fast can't date a sale in the future.
    return at.getTime() > now + CLOCK_SKEW_MS ? new Date(now) : at;
  }

  /** The provisional number must come from a block this restaurant reserved. */
  private async assertRefIsOurs(restaurantId: string, ref: string) {
    const m = OFFLINE_REF_PATTERN.exec(ref);
    const n = m ? Number(m[2]) : NaN;
    const block = m
      ? await this.prisma.receiptBlock.findFirst({
          where: {
            restaurantId,
            register: { code: m[1] },
            fromNo: { lte: n },
            toNo: { gte: n },
          },
          select: { id: true },
        })
      : null;
    if (!block) {
      throw AppException.unprocessable(
        ErrorCode.VALIDATION_FAILED,
        `Offline number ${ref} wasn’t reserved by this shop.`,
      );
    }
  }

  private describe(error: unknown): NonNullable<SyncResult['error']> {
    if (error instanceof HttpException) {
      const body = error.getResponse() as { code?: string; message?: string };
      return {
        code: body.code ?? ErrorCode.INTERNAL_ERROR,
        message: body.message ?? error.message,
        status: error.getStatus(),
      };
    }
    this.logger.error(
      `Offline sync failed: ${error instanceof Error ? error.stack : error}`,
    );
    return {
      code: ErrorCode.INTERNAL_ERROR,
      message: 'Something went wrong syncing this sale. It will be retried.',
      status: 500,
    };
  }
}
