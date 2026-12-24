-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');

-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'PARTIALLY_REFUNDED';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "methodLabel" TEXT,
ADD COLUMN     "providerPaymentId" TEXT,
ADD COLUMN     "receiptEmail" TEXT,
ADD COLUMN     "receiptNumber" TEXT,
ADD COLUMN     "refundedAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "receiptCounter" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'PENDING',
    "providerRefundId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Refund_providerRefundId_key" ON "Refund"("providerRefundId");

-- CreateIndex
CREATE INDEX "Refund_paymentId_idx" ON "Refund"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentWebhookEvent_provider_eventId_key" ON "PaymentWebhookEvent"("provider", "eventId");

-- CreateIndex
CREATE INDEX "Payment_providerRef_idx" ON "Payment"("providerRef");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_restaurantId_receiptNumber_key" ON "Payment"("restaurantId", "receiptNumber");

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Refunds are positive; the refunded total never goes negative.
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_amount_check" CHECK ("amount" > 0);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_refunded_check" CHECK ("refundedAmount" >= 0);

-- Backfill: number existing paid payments per restaurant in time order, and
-- move each restaurant's counter past them (format matches receiptNumberFor()).
WITH numbered AS (
  SELECT "id", "restaurantId", "createdAt",
         row_number() OVER (PARTITION BY "restaurantId" ORDER BY "createdAt", "id") AS seq
  FROM "Payment" WHERE "status" = 'PAID'
)
UPDATE "Payment" p
SET "receiptNumber" = 'SD-' || to_char(n."createdAt", 'YYMMDD') || '-' || lpad(n.seq::text, 4, '0')
FROM numbered n WHERE n."id" = p."id";

UPDATE "Restaurant" r
SET "receiptCounter" = c.cnt
FROM (SELECT "restaurantId", count(*)::int AS cnt FROM "Payment" WHERE "status" = 'PAID' GROUP BY "restaurantId") c
WHERE c."restaurantId" = r."id";
