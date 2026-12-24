-- CreateEnum
CREATE TYPE "BusinessType" AS ENUM ('RESTAURANT', 'CAFE', 'TAKEAWAY', 'RETAIL');

-- CreateEnum
CREATE TYPE "TaxClass" AS ENUM ('STANDARD', 'EXEMPT');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('PERCENT', 'AMOUNT');

-- CreateEnum
CREATE TYPE "ShiftStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "CashMovementType" AS ENUM ('PAID_IN', 'PAID_OUT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrderSource" ADD VALUE 'POS';
ALTER TYPE "OrderSource" ADD VALUE 'COUNTER_QR';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrderStatus" ADD VALUE 'DRAFT';
ALTER TYPE "OrderStatus" ADD VALUE 'HELD';
ALTER TYPE "OrderStatus" ADD VALUE 'PENDING_PAYMENT';
ALTER TYPE "OrderStatus" ADD VALUE 'EXPIRED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrderType" ADD VALUE 'TAKEAWAY';
ALTER TYPE "OrderType" ADD VALUE 'COUNTER';

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'OTHER';

-- AlterEnum
ALTER TYPE "PaymentSource" ADD VALUE 'POS';

-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'CASHIER';

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN     "barcode" TEXT,
ADD COLUMN     "isRetailProduct" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isSystem" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openPrice" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "quickKey" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sku" TEXT,
ADD COLUMN     "taxClass" "TaxClass" NOT NULL DEFAULT 'STANDARD',
ADD COLUMN     "variantName" TEXT,
ADD COLUMN     "variantOf" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "cashierId" TEXT,
ADD COLUMN     "counterCode" TEXT,
ADD COLUMN     "discountApprovedById" TEXT,
ADD COLUMN     "discountReason" TEXT,
ADD COLUMN     "discountTotal" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "discountType" "DiscountType",
ADD COLUMN     "discountValue" DECIMAL(10,2),
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "heldLabel" TEXT,
ADD COLUMN     "offlineRef" TEXT,
ADD COLUMN     "payIdempotencyKey" TEXT,
ADD COLUMN     "pickupToken" INTEGER,
ADD COLUMN     "receiptNo" TEXT,
ADD COLUMN     "registerId" TEXT,
ADD COLUMN     "serviceCharge" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "shiftId" TEXT,
ADD COLUMN     "voidReason" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "lineDiscount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "modifiers" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "nameOverride" TEXT,
ADD COLUMN     "refundedQty" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "shiftId" TEXT;

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "issuedById" TEXT,
ADD COLUMN     "lines" JSONB,
ADD COLUMN     "method" "PaymentMethod",
ADD COLUMN     "orderId" TEXT,
ADD COLUMN     "restock" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "shiftId" TEXT;

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "businessType" "BusinessType" NOT NULL DEFAULT 'RESTAURANT',
ADD COLUMN     "displayToken" TEXT,
ADD COLUMN     "kitchenEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "maxCashierDiscountPct" DECIMAL(5,2) NOT NULL DEFAULT 10,
ADD COLUMN     "payAtCounterEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pendingOrderTtlMinutes" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "qrOrderingEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "receiptFooter" TEXT,
ADD COLUMN     "receiptHeader" TEXT,
ADD COLUMN     "sendToKitchenBeforePayment" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tablesEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "taxInclusive" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "pinFailedAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pinHash" TEXT,
ADD COLUMN     "pinLockedUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Register" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Register_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosShift" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "registerId" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "status" "ShiftStatus" NOT NULL DEFAULT 'OPEN',
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "openingFloat" DECIMAL(10,2) NOT NULL,
    "expectedCash" DECIMAL(10,2),
    "countedCash" DECIMAL(10,2),
    "variance" DECIMAL(10,2),
    "closeNote" TEXT,

    CONSTRAINT "PosShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashMovement" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "type" "CashMovementType" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReceiptSequence" (
    "restaurantId" TEXT NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "lastNo" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ReceiptSequence_pkey" PRIMARY KEY ("restaurantId","fiscalYear")
);

-- CreateTable
CREATE TABLE "PickupTokenCounter" (
    "restaurantId" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "lastNo" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PickupTokenCounter_pkey" PRIMARY KEY ("restaurantId","businessDate")
);

-- CreateTable
CREATE TABLE "ReceiptBlock" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "registerId" TEXT NOT NULL,
    "fromNo" INTEGER NOT NULL,
    "toNo" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReceiptBlock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "actorId" TEXT,
    "approvedById" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Register_restaurantId_idx" ON "Register"("restaurantId");

-- CreateIndex
CREATE UNIQUE INDEX "Register_restaurantId_code_key" ON "Register"("restaurantId", "code");

-- CreateIndex
CREATE INDEX "PosShift_restaurantId_openedAt_idx" ON "PosShift"("restaurantId", "openedAt");

-- CreateIndex
CREATE INDEX "PosShift_cashierId_openedAt_idx" ON "PosShift"("cashierId", "openedAt");

-- CreateIndex
CREATE INDEX "CashMovement_shiftId_idx" ON "CashMovement"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "ReceiptBlock_registerId_fromNo_key" ON "ReceiptBlock"("registerId", "fromNo");

-- CreateIndex
CREATE INDEX "AuditLog_restaurantId_createdAt_idx" ON "AuditLog"("restaurantId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId");

-- CreateIndex
CREATE INDEX "MenuItem_restaurantId_sku_idx" ON "MenuItem"("restaurantId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "MenuItem_restaurantId_barcode_key" ON "MenuItem"("restaurantId", "barcode");

-- CreateIndex
CREATE INDEX "Order_shiftId_idx" ON "Order"("shiftId");

-- CreateIndex
CREATE INDEX "Order_restaurantId_status_expiresAt_idx" ON "Order"("restaurantId", "status", "expiresAt");

-- CreateIndex
CREATE INDEX "Order_restaurantId_paidAt_idx" ON "Order"("restaurantId", "paidAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_restaurantId_receiptNo_key" ON "Order"("restaurantId", "receiptNo");

-- CreateIndex
CREATE UNIQUE INDEX "Order_restaurantId_payIdempotencyKey_key" ON "Order"("restaurantId", "payIdempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Order_restaurantId_offlineRef_key" ON "Order"("restaurantId", "offlineRef");

-- CreateIndex
CREATE INDEX "Payment_shiftId_idx" ON "Payment"("shiftId");

-- CreateIndex
CREATE INDEX "Refund_orderId_idx" ON "Refund"("orderId");

-- CreateIndex
CREATE INDEX "Refund_shiftId_idx" ON "Refund"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "Restaurant_displayToken_key" ON "Restaurant"("displayToken");

-- AddForeignKey
ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_variantOf_fkey" FOREIGN KEY ("variantOf") REFERENCES "MenuItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_discountApprovedById_fkey" FOREIGN KEY ("discountApprovedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Register" ADD CONSTRAINT "Register_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptBlock" ADD CONSTRAINT "ReceiptBlock_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Module 11 invariants the Prisma schema can't express.
-- ---------------------------------------------------------------------------

-- One OPEN shift per cashier, and one per register.
CREATE UNIQUE INDEX "PosShift_one_open_per_cashier" ON "PosShift"("cashierId") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "PosShift_one_open_per_register" ON "PosShift"("registerId") WHERE "status" = 'OPEN';

ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_openingFloat_nonneg" CHECK ("openingFloat" >= 0);
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_countedCash_nonneg" CHECK ("countedCash" IS NULL OR "countedCash" >= 0);
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "Order" ADD CONSTRAINT "Order_discountTotal_nonneg" CHECK ("discountTotal" >= 0);
ALTER TABLE "Order" ADD CONSTRAINT "Order_discountValue_nonneg" CHECK ("discountValue" IS NULL OR "discountValue" >= 0);
ALTER TABLE "Order" ADD CONSTRAINT "Order_serviceCharge_nonneg" CHECK ("serviceCharge" >= 0);
ALTER TABLE "Order" ADD CONSTRAINT "Order_pickupToken_positive" CHECK ("pickupToken" IS NULL OR "pickupToken" > 0);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_lineDiscount_nonneg" CHECK ("lineDiscount" >= 0);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_refundedQty_range" CHECK ("refundedQty" >= 0 AND "refundedQty" <= "quantity");
ALTER TABLE "Restaurant" ADD CONSTRAINT "Restaurant_maxCashierDiscountPct_range" CHECK ("maxCashierDiscountPct" >= 0 AND "maxCashierDiscountPct" <= 100);
ALTER TABLE "Restaurant" ADD CONSTRAINT "Restaurant_pendingOrderTtl_range" CHECK ("pendingOrderTtlMinutes" BETWEEN 5 AND 240);
ALTER TABLE "ReceiptSequence" ADD CONSTRAINT "ReceiptSequence_lastNo_nonneg" CHECK ("lastNo" >= 0);
ALTER TABLE "ReceiptBlock" ADD CONSTRAINT "ReceiptBlock_range" CHECK ("fromNo" > 0 AND "toNo" >= "fromNo");
