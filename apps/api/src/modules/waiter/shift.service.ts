import { Injectable } from '@nestjs/common';
import { ErrorCode, ShiftState, WaiterAssignedEvent } from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { EventsService } from '../realtime/events.service';
import { AssignmentService } from '../tables/assignment.service';

// Clock in / out. Only staff with an open shift receive auto-assigned
// tables; a partial unique index guarantees at most one open shift each.
@Injectable()
export class ShiftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignment: AssignmentService,
    private readonly events: EventsService,
  ) {}

  async state(restaurantId: string, userId: string): Promise<ShiftState> {
    const open = await this.prisma.waiterShift.findFirst({
      where: { restaurantId, userId, endedAt: null },
      select: { startedAt: true },
    });
    return {
      onShift: !!open,
      startedAt: open?.startedAt.toISOString() ?? null,
    };
  }

  async start(restaurantId: string, userId: string): Promise<ShiftState> {
    let result: { startedAt: Date; assigned: WaiterAssignedEvent[] };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const shift = await tx.waiterShift.create({
          data: { restaurantId, userId },
        });
        // Pick up seated tables nobody on shift is looking after.
        const assigned = await this.assignment.fillGaps(tx, restaurantId);
        return { startedAt: shift.startedAt, assigned };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw AppException.conflict(
          ErrorCode.SHIFT_ALREADY_OPEN,
          "You're already on shift.",
        );
      }
      throw error;
    }
    this.events.emitShiftChanged({
      restaurantId,
      userId,
      onShift: true,
      startedAt: result.startedAt.toISOString(),
    });
    result.assigned.forEach((e) => this.events.emitWaiterAssigned(e));
    return { onShift: true, startedAt: result.startedAt.toISOString() };
  }

  async end(restaurantId: string, userId: string): Promise<ShiftState> {
    const handedOver = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.waiterShift.updateMany({
        where: { restaurantId, userId, endedAt: null },
        data: { endedAt: new Date() },
      });
      if (count === 0) {
        throw AppException.conflict(
          ErrorCode.SHIFT_NOT_OPEN,
          "You're not on shift.",
        );
      }
      // Guests at this waiter's tables still need someone.
      return this.assignment.handOver(tx, restaurantId, userId);
    });
    this.events.emitShiftChanged({
      restaurantId,
      userId,
      onShift: false,
      startedAt: null,
    });
    handedOver.forEach((e) => this.events.emitWaiterAssigned(e));
    return { onShift: false, startedAt: null };
  }
}
