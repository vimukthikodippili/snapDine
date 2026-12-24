import { MenuItem, Prisma, ShiftStatus as DbShiftStatus } from '@prisma/client';
import { ErrorCode, UserRole } from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';

type Db = Prisma.TransactionClient;

/** Who is acting at the register (from the verified staff token). */
export interface PosActor {
  userId: string;
  role: UserRole;
}

export const isManager = (actor: PosActor) =>
  actor.role === UserRole.RESTAURANT_ADMIN;

export const personName = (u: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email;

export const PERSON = {
  select: { firstName: true, lastName: true, email: true },
} as const;

/** A short, stable reference for a sale that has no receipt number yet. */
export const saleRef = (orderId: string) =>
  `#${orderId.slice(-6).toUpperCase()}`;

/** "Front till": label snapshot for audit entries about a register's shift. */
export async function registerName(db: Db, registerId: string) {
  const r = await db.register.findUnique({
    where: { id: registerId },
    select: { name: true },
  });
  return r?.name ?? null;
}

export async function shiftRegisterName(db: Db, shiftId: string) {
  const s = await db.posShift.findUnique({
    where: { id: shiftId },
    select: { register: { select: { name: true } } },
  });
  return s?.register.name ?? null;
}

/** yyyy-mm-dd in the restaurant's timezone. */
export function businessDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** "#42": next pickup token for today, gap-free and rolled back with the sale. */
export async function nextPickupToken(
  db: Db,
  restaurantId: string,
  at: Date,
  timeZone: string,
): Promise<number> {
  const day = businessDate(at, timeZone);
  const [row] = await db.$queryRaw<Array<{ lastNo: number }>>`
    INSERT INTO "PickupTokenCounter" ("restaurantId", "businessDate", "lastNo")
    VALUES (${restaurantId}, ${day}, 1)
    ON CONFLICT ("restaurantId", "businessDate")
    DO UPDATE SET "lastNo" = "PickupTokenCounter"."lastNo" + 1
    RETURNING "lastNo"`;
  return row!.lastNo;
}

/**
 * The hidden per-restaurant "Quick sale" item that open-price lines with no
 * menu entry hang off (OrderItem always points at a MenuItem). Archived, so
 * no menu ever shows it.
 */
export async function quickSaleItem(
  db: Db,
  restaurantId: string,
): Promise<MenuItem> {
  const existing = await db.menuItem.findFirst({
    where: { restaurantId, isSystem: true },
  });
  if (existing) return existing;
  try {
    return await db.menuItem.create({
      data: {
        restaurantId,
        name: 'Quick sale',
        price: 0,
        openPrice: true,
        isRetailProduct: true,
        isSystem: true,
        archivedAt: new Date(),
        sortOrder: 9999,
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return db.menuItem.findFirstOrThrow({
      where: { restaurantId, isSystem: true },
    });
  }
}

/** The actor's open register shift, or 403 SHIFT_REQUIRED. */
export async function requireOpenShift(
  db: Db,
  restaurantId: string,
  userId: string,
) {
  const shift = await db.posShift.findFirst({
    where: { restaurantId, cashierId: userId, status: DbShiftStatus.OPEN },
    select: { id: true, registerId: true },
  });
  if (!shift) {
    throw AppException.forbidden(
      ErrorCode.SHIFT_REQUIRED,
      'Open a shift on a register before selling.',
    );
  }
  return shift;
}

export function notEditable(message = 'This sale can no longer be changed.') {
  return AppException.conflict(ErrorCode.ORDER_NOT_EDITABLE, message);
}
