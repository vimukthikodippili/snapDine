import { HttpStatus, Injectable } from '@nestjs/common';
import { UserRole as DbUserRole } from '@prisma/client';
import {
  AuditCategory,
  AuditOutcome,
  AuditSeverity,
  ErrorCode,
  PinStatus,
  POS_LIMITS,
} from '@snapdine/types';
import * as bcrypt from 'bcrypt';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

// PINs are short, so they are only ever checked against this restaurant's
// active admins, and wrong guesses lock the account making them.
const PIN_COST = 10;

export interface Approver {
  id: string;
  name: string;
}

@Injectable()
export class ManagerPinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async setPin(userId: string, password: string, pin: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true, role: true },
    });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw AppException.forbidden(
        ErrorCode.AUTH_INVALID_CREDENTIALS,
        'That password isn’t right.',
      );
    }
    if (user.role !== DbUserRole.RESTAURANT_ADMIN) {
      throw AppException.forbidden(
        ErrorCode.AUTH_FORBIDDEN_ROLE,
        'Only owners and managers have an approval PIN.',
      );
    }
    if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Pick a PIN that’s harder to guess than repeated or sequential digits.',
        [{ field: 'pin', message: 'Too easy to guess' }],
      );
    }
    const pinHash = await bcrypt.hash(pin, PIN_COST);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const after = await tx.user.update({
        where: { id: userId },
        data: { pinHash },
      });
      // The PIN itself is masked: the entry only says it changed.
      await this.audit.change(tx, {
        model: 'User',
        before,
        after,
        action: 'auth.pin_changed',
        severity: AuditSeverity.NOTICE,
      });
    });
  }

  async status(userId: string): Promise<PinStatus> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { pinHash: true, pinLockedUntil: true },
    });
    const lockedUntil =
      user?.pinLockedUntil && user.pinLockedUntil > new Date()
        ? user.pinLockedUntil.toISOString()
        : null;
    return { hasPin: !!user?.pinHash, lockedUntil };
  }

  /** An owner unlocks a cashier who mistyped too often. */
  async unlock(restaurantId: string, userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findFirst({
        where: { id: userId, restaurantId },
      });
      if (!before) return;
      const after = await tx.user.update({
        where: { id: userId },
        data: { pinFailedAttempts: 0, pinLockedUntil: null },
      });
      await this.audit.change(tx, {
        model: 'User',
        before,
        after,
        action: 'security.pin_unlocked',
        severity: AuditSeverity.NOTICE,
      });
    });
  }

  /**
   * Which manager does this PIN belong to? Throws 423 PIN_LOCKED while the
   * entering account is locked, 403 PIN_INVALID for a wrong PIN (counting
   * towards the lock). Runs outside any sale transaction, so a failed try is
   * still counted when the request fails.
   */
  async verify(
    restaurantId: string,
    enteredBy: string,
    pin: string,
  ): Promise<Approver> {
    const actor = await this.prisma.user.findFirst({
      where: { id: enteredBy, restaurantId },
      select: { pinLockedUntil: true },
    });
    if (actor?.pinLockedUntil && actor.pinLockedUntil > new Date()) {
      throw this.locked(actor.pinLockedUntil);
    }

    const managers = await this.prisma.user.findMany({
      where: {
        restaurantId,
        role: DbUserRole.RESTAURANT_ADMIN,
        isActive: true,
        pinHash: { not: null },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        pinHash: true,
      },
    });
    if (!managers.length) {
      throw AppException.unprocessable(
        ErrorCode.PIN_NOT_SET,
        'No manager has set an approval PIN yet. An owner can add one in Settings → Business.',
      );
    }
    for (const m of managers) {
      if (await bcrypt.compare(pin, m.pinHash!)) {
        await this.prisma.user.updateMany({
          where: { id: enteredBy, pinFailedAttempts: { gt: 0 } },
          data: { pinFailedAttempts: 0, pinLockedUntil: null },
        });
        // What was approved (discount, refund) is on that action's own entry.
        return {
          id: m.id,
          name: [m.firstName, m.lastName].filter(Boolean).join(' ') || m.email,
        };
      }
    }

    // Atomic count, so parallel guesses can't slip past the limit.
    const [row] = await this.prisma.$queryRaw<
      Array<{ pinFailedAttempts: number }>
    >`
      UPDATE "User" SET "pinFailedAttempts" = "pinFailedAttempts" + 1
      WHERE id = ${enteredBy}
      RETURNING "pinFailedAttempts"`;
    const tries = row?.pinFailedAttempts ?? 1;
    if (tries >= POS_LIMITS.pinMaxAttempts) {
      const until = new Date(Date.now() + POS_LIMITS.pinLockMinutes * 60_000);
      await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: enteredBy },
          data: { pinLockedUntil: until, pinFailedAttempts: 0 },
        });
        await this.audit.record(
          {
            category: AuditCategory.SECURITY,
            action: 'security.pin_locked',
            restaurantId,
            severity: AuditSeverity.CRITICAL,
            outcome: AuditOutcome.DENIED,
            entity: {
              type: 'User',
              id: user.id,
              label:
                [user.firstName, user.lastName].filter(Boolean).join(' ') ||
                user.email,
            },
            metadata: { lockedUntil: until.toISOString(), attempts: tries },
          },
          { db: tx },
        );
      });
      throw this.locked(until);
    }
    // Each wrong guess is a security event in its own right.
    await this.audit.record({
      category: AuditCategory.SECURITY,
      action: 'security.pin_rejected',
      restaurantId,
      outcome: AuditOutcome.DENIED,
      metadata: { attempt: tries, of: POS_LIMITS.pinMaxAttempts },
    });
    const left = POS_LIMITS.pinMaxAttempts - tries;
    throw AppException.forbidden(
      ErrorCode.PIN_INVALID,
      `That PIN isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
    );
  }

  private locked(until: Date) {
    const minutes = Math.max(
      1,
      Math.ceil((until.getTime() - Date.now()) / 60_000),
    );
    return new AppException(
      ErrorCode.PIN_LOCKED,
      `Too many wrong PINs. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      423 as HttpStatus, // Locked
      [
        {
          field: 'managerPin',
          message: 'Locked',
          lockedUntil: until.toISOString(),
        },
      ],
    );
  }
}
