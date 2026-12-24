import { Injectable } from '@nestjs/common';
import { Prisma, ShiftStatus as DbShiftStatus } from '@prisma/client';
import {
  BusinessSettings,
  BusinessType,
  ErrorCode,
  RegisterView,
} from '@snapdine/types';
import { randomBytes } from 'crypto';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { EventsService } from '../realtime/events.service';
import { UpdateBusinessSettingsDto, UpsertRegisterDto } from './dto/pos.dto';
import { PERSON, personName } from './pos-support';
import { AuditService } from '../audit/audit.service';
import { omit } from '../audit/lib/diff';

@Injectable()
export class PosAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  // --- Business type & switches ----------------------------------------------------------

  async business(restaurantId: string): Promise<BusinessSettings> {
    const r = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
    });
    return {
      businessType: r.businessType as BusinessType,
      tablesEnabled: r.tablesEnabled,
      kitchenEnabled: r.kitchenEnabled,
      qrOrderingEnabled: r.qrOrderingEnabled,
      taxInclusive: r.taxInclusive,
      maxCashierDiscountPct: r.maxCashierDiscountPct.toFixed(2),
      receiptHeader: r.receiptHeader,
      receiptFooter: r.receiptFooter,
      payAtCounterEnabled: r.payAtCounterEnabled,
      sendToKitchenBeforePayment: r.sendToKitchenBeforePayment,
      pendingOrderTtlMinutes: r.pendingOrderTtlMinutes,
      boardPath: r.displayToken ? `/board/${r.displayToken}` : null,
    };
  }

  async updateBusiness(
    restaurantId: string,
    actorId: string,
    dto: UpdateBusinessSettingsDto,
  ): Promise<BusinessSettings> {
    const before = await this.business(restaurantId);
    if (dto.tablesEnabled === false && before.tablesEnabled) {
      // Turning tables off while guests are seated would strand their bills.
      const seated = await this.prisma.restaurantTable.count({
        where: { restaurantId, status: { not: 'AVAILABLE' } },
      });
      if (seated) {
        throw AppException.conflict(
          ErrorCode.FEATURE_DISABLED,
          `${seated} table${seated === 1 ? ' is' : 's are'} still in use. Settle and clear ${seated === 1 ? 'it' : 'them'} before switching tables off.`,
          [{ field: 'tablesEnabled', message: 'Tables in use', seated }],
        );
      }
    }
    const data: Prisma.RestaurantUpdateInput = {
      ...dto,
      ...(dto.maxCashierDiscountPct !== undefined
        ? {
            maxCashierDiscountPct: new Prisma.Decimal(
              dto.maxCashierDiscountPct,
            ),
          }
        : {}),
      ...(dto.receiptHeader !== undefined
        ? { receiptHeader: dto.receiptHeader || null }
        : {}),
      ...(dto.receiptFooter !== undefined
        ? { receiptFooter: dto.receiptFooter || null }
        : {}),
      // QR table ordering needs tables.
      ...(dto.tablesEnabled === false ? { qrOrderingEnabled: false } : {}),
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.restaurant.update({ where: { id: restaurantId }, data });
      await this.audit.change(tx, {
        model: 'Restaurant',
        restaurantId,
        before: { id: restaurantId, ...before },
        after: { id: restaurantId, ...before, ...dto },
      });
    });
    return this.business(restaurantId);
  }

  /** A new secret link for the pickup-token screen (the old one stops working). */
  async rotateBoard(restaurantId: string): Promise<BusinessSettings> {
    await this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { displayToken: randomBytes(18).toString('base64url') },
    });
    // Screens on the old link stop showing anything at once.
    this.events.disconnectBoards(restaurantId);
    return this.business(restaurantId);
  }

  // --- Registers ---------------------------------------------------------------------------

  async registers(restaurantId: string): Promise<RegisterView[]> {
    const rows = await this.prisma.register.findMany({
      where: { restaurantId },
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
      include: {
        shifts: {
          where: { status: DbShiftStatus.OPEN },
          include: { cashier: PERSON },
          take: 1,
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      isActive: r.isActive,
      openShift: r.shifts[0]
        ? {
            id: r.shifts[0].id,
            cashierName: personName(r.shifts[0].cashier),
            openedAt: r.shifts[0].openedAt.toISOString(),
          }
        : null,
    }));
  }

  async createRegister(restaurantId: string, dto: UpsertRegisterDto) {
    try {
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.register.create({
          data: {
            restaurantId,
            name: dto.name,
            code: dto.code,
            isActive: dto.isActive ?? true,
          },
        });
        await this.audit.change(tx, {
          model: 'Register',
          before: null,
          after: created,
        });
      });
    } catch (error) {
      throw this.codeTaken(error, dto.code);
    }
    return this.registers(restaurantId);
  }

  async updateRegister(
    restaurantId: string,
    id: string,
    dto: UpsertRegisterDto,
  ) {
    const register = await this.prisma.register.findFirst({
      where: { id, restaurantId },
      include: { shifts: { where: { status: DbShiftStatus.OPEN }, take: 1 } },
    });
    if (!register) {
      throw AppException.notFound(
        ErrorCode.REGISTER_NOT_FOUND,
        'That register doesn’t exist.',
      );
    }
    if (dto.isActive === false && register.shifts.length) {
      throw AppException.conflict(
        ErrorCode.SHIFT_ALREADY_OPEN,
        'Someone is selling on this register. Close their shift first.',
      );
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.register.update({
          where: { id },
          data: {
            name: dto.name,
            code: dto.code,
            isActive: dto.isActive ?? register.isActive,
          },
        });
        const before = omit(register, 'shifts');
        await this.audit.change(tx, {
          model: 'Register',
          before,
          after: updated,
        });
      });
    } catch (error) {
      throw this.codeTaken(error, dto.code);
    }
    return this.registers(restaurantId);
  }

  private codeTaken(error: unknown, code: string) {
    if (!isUniqueViolation(error)) return error;
    return AppException.conflict(
      ErrorCode.RESOURCE_CONFLICT,
      `Another register already uses the code ${code}.`,
      [{ field: 'code', message: 'Already used' }],
    );
  }
}
