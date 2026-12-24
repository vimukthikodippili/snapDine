import { Prisma } from '@prisma/client';

// Receipt numbers (Module 11): one gap-free series per restaurant per Indian
// financial year (1 April – 31 March, in the restaurant's timezone), shared
// by every channel — register, QR, waiter and online payments alike.
//   SD/2026-27/000042
// Receipts issued before Module 11 keep their old "SD-yymmdd-NNNN" numbers.

/** "2026-27" for any instant between 1 Apr 2026 and 31 Mar 2027 (local time). */
export function fiscalYearFor(issuedAt: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(issuedAt);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function receiptNumberFor(seq: number, fiscalYear: string): string {
  return `SD/${fiscalYear}/${String(seq).padStart(6, '0')}`;
}

export const RECEIPT_NUMBER_PATTERN = /^SD\/\d{4}-\d{2}\/\d{6,}$/;

/**
 * Takes the restaurant's next receipt number inside the caller's transaction.
 * The upsert row-locks this year's sequence, which serialises concurrent
 * payments; a rolled-back payment rolls the counter back too — so numbers are
 * sequential and gap-free.
 */
export async function nextReceiptNumber(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  issuedAt: Date,
): Promise<string> {
  const restaurant = await tx.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true },
  });
  if (!restaurant)
    throw new Error(
      `Restaurant ${restaurantId} not found for receipt numbering`,
    );
  const fiscalYear = fiscalYearFor(issuedAt, restaurant.timezone);
  const [row] = await tx.$queryRaw<Array<{ lastNo: number }>>`
    INSERT INTO "ReceiptSequence" ("restaurantId", "fiscalYear", "lastNo")
    VALUES (${restaurantId}, ${fiscalYear}, 1)
    ON CONFLICT ("restaurantId", "fiscalYear")
    DO UPDATE SET "lastNo" = "ReceiptSequence"."lastNo" + 1
    RETURNING "lastNo"`;
  return receiptNumberFor(row.lastNo, fiscalYear);
}
