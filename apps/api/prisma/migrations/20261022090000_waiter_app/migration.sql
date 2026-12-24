-- CreateEnum
CREATE TYPE "OrderSource" AS ENUM ('QR_GUEST', 'WAITER_MANUAL');

-- CreateEnum
CREATE TYPE "PaymentSource" AS ENUM ('WAITER_MANUAL', 'ONLINE');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "createdByUserId" TEXT,
ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "source" "OrderSource" NOT NULL DEFAULT 'QR_GUEST';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "changeGiven" DECIMAL(10,2),
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "receivedByUserId" TEXT,
ADD COLUMN     "restaurantId" TEXT,
ADD COLUMN     "serviceCharge" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "source" "PaymentSource" NOT NULL DEFAULT 'ONLINE',
ADD COLUMN     "subtotal" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tableId" TEXT,
ADD COLUMN     "taxAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tenderedAmount" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "Tip" ADD COLUMN     "method" "PaymentMethod",
ADD COLUMN     "paymentId" TEXT,
ADD COLUMN     "restaurantId" TEXT,
ADD COLUMN     "source" "PaymentSource" NOT NULL DEFAULT 'ONLINE';

-- Backfill tenant ids on any existing payment/tip rows from their order,
-- then enforce them (rows are always tenant-scoped from now on).
UPDATE "Payment" p SET "restaurantId" = o."restaurantId" FROM "Order" o WHERE o."id" = p."orderId";
UPDATE "Tip" t SET "restaurantId" = o."restaurantId" FROM "Order" o WHERE o."id" = t."orderId";
ALTER TABLE "Payment" ALTER COLUMN "restaurantId" SET NOT NULL;
ALTER TABLE "Tip" ALTER COLUMN "restaurantId" SET NOT NULL;

-- Money is never negative; tips are strictly positive.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amounts_check"
  CHECK ("amount" >= 0 AND ("tenderedAmount" IS NULL OR "tenderedAmount" >= 0) AND ("changeGiven" IS NULL OR "changeGiven" >= 0));
ALTER TABLE "Tip" ADD CONSTRAINT "Tip_amount_check" CHECK ("amount" > 0);

-- CreateTable
CREATE TABLE "WaiterShift" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "WaiterShift_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WaiterShift_restaurantId_endedAt_idx" ON "WaiterShift"("restaurantId", "endedAt");

-- CreateIndex
CREATE INDEX "WaiterShift_userId_startedAt_idx" ON "WaiterShift"("userId", "startedAt");

-- CreateIndex
CREATE INDEX "Payment_restaurantId_createdAt_idx" ON "Payment"("restaurantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_restaurantId_idempotencyKey_key" ON "Payment"("restaurantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "Tip_recipientUserId_createdAt_idx" ON "Tip"("recipientUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "RestaurantTable"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_receivedByUserId_fkey" FOREIGN KEY ("receivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tip" ADD CONSTRAINT "Tip_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tip" ADD CONSTRAINT "Tip_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tip" ADD CONSTRAINT "Tip_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaiterShift" ADD CONSTRAINT "WaiterShift_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaiterShift" ADD CONSTRAINT "WaiterShift_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- At most one open shift per waiter (Prisma can't express partial indexes).
CREATE UNIQUE INDEX "WaiterShift_one_open_per_user" ON "WaiterShift"("userId") WHERE "endedAt" IS NULL;
