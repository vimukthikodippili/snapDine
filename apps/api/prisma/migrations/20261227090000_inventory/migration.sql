-- Module 10: inventory & low-stock alerts.

-- CreateEnum
CREATE TYPE "InventoryItemType" AS ENUM ('INGREDIENT', 'SUPPLY');

-- CreateEnum
CREATE TYPE "InventoryUnit" AS ENUM ('KG', 'G', 'L', 'ML', 'PCS');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('PURCHASE', 'SALE', 'WASTE', 'ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "WasteReason" AS ENUM ('SPOILED', 'DROPPED', 'OVERCOOKED', 'STAFF_MEAL', 'OTHER');

-- CreateEnum
CREATE TYPE "StockLevel" AS ENUM ('IN_STOCK', 'LOW', 'CRITICAL', 'OUT');

-- CreateEnum
CREATE TYPE "StockAlertStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "MenuTrackingMode" AS ENUM ('NONE', 'PORTIONS', 'RECIPE');

-- CreateEnum
CREATE TYPE "UnavailableReason" AS ENUM ('MANUAL', 'AUTO_OUT_OF_STOCK');

-- CreateEnum
CREATE TYPE "SoldOutDisplay" AS ENUM ('SHOW', 'HIDE');

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN     "portionsRemaining" INTEGER,
ADD COLUMN     "trackingMode" "MenuTrackingMode" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "unavailableReason" "UnavailableReason";

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "needsStockReview" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stockDeductedAt" TIMESTAMP(3),
ADD COLUMN     "stockReversedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "lastStockDigestAt" TIMESTAMP(3),
ADD COLUMN     "lowPortionsThreshold" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "soldOutDisplay" "SoldOutDisplay" NOT NULL DEFAULT 'SHOW';

-- AlterTable
ALTER TABLE "SubscriptionPlan" ADD COLUMN     "inventoryEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "Supplier" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "notes" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryItem" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "InventoryItemType" NOT NULL,
    "unit" "InventoryUnit" NOT NULL,
    "category" TEXT,
    "currentQty" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "reorderLevel" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "criticalLevel" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "reorderToQty" DECIMAL(12,3),
    "costPerUnit" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "level" "StockLevel" NOT NULL DEFAULT 'OUT',
    "supplierId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecipeLine" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "qtyPerPortion" DECIMAL(12,3) NOT NULL,

    CONSTRAINT "RecipeLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "inventoryItemId" TEXT,
    "menuItemId" TEXT,
    "type" "StockMovementType" NOT NULL,
    "qtyDelta" DECIMAL(12,3) NOT NULL,
    "qtyAfter" DECIMAL(12,3) NOT NULL,
    "unitCost" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "wasteReason" "WasteReason",
    "reason" TEXT,
    "orderId" TEXT,
    "orderItemId" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockAlert" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "level" "StockLevel" NOT NULL,
    "status" "StockAlertStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "StockAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "userId" TEXT,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "userId" TEXT NOT NULL,
    "emailStockAlerts" BOOLEAN NOT NULL DEFAULT true,
    "dailyDigest" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "Supplier_restaurantId_idx" ON "Supplier"("restaurantId");

-- CreateIndex
CREATE INDEX "InventoryItem_restaurantId_isActive_level_idx" ON "InventoryItem"("restaurantId", "isActive", "level");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryItem_restaurantId_name_key" ON "InventoryItem"("restaurantId", "name");

-- CreateIndex
CREATE INDEX "RecipeLine_inventoryItemId_idx" ON "RecipeLine"("inventoryItemId");

-- CreateIndex
CREATE UNIQUE INDEX "RecipeLine_menuItemId_inventoryItemId_key" ON "RecipeLine"("menuItemId", "inventoryItemId");

-- CreateIndex
CREATE INDEX "StockMovement_restaurantId_createdAt_idx" ON "StockMovement"("restaurantId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_inventoryItemId_createdAt_idx" ON "StockMovement"("inventoryItemId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_menuItemId_createdAt_idx" ON "StockMovement"("menuItemId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_orderId_idx" ON "StockMovement"("orderId");

-- CreateIndex
CREATE INDEX "StockAlert_restaurantId_status_idx" ON "StockAlert"("restaurantId", "status");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_restaurantId_createdAt_idx" ON "Notification"("restaurantId", "createdAt");

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAlert" ADD CONSTRAINT "StockAlert_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAlert" ADD CONSTRAINT "StockAlert_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- --- Integrity rules Prisma can't express -----------------------------------------

-- A sale deduction / reversal per order line and item can be applied only once.
CREATE UNIQUE INDEX "StockMovement_once_per_order_item_inventory"
  ON "StockMovement"("orderItemId", "inventoryItemId", "type")
  WHERE "orderItemId" IS NOT NULL AND "inventoryItemId" IS NOT NULL;
CREATE UNIQUE INDEX "StockMovement_once_per_order_item_dish"
  ON "StockMovement"("orderItemId", "menuItemId", "type")
  WHERE "orderItemId" IS NOT NULL AND "menuItemId" IS NOT NULL;

-- One OPEN alert per item and level ("fires once when it crosses").
CREATE UNIQUE INDEX "StockAlert_one_open_per_level"
  ON "StockAlert"("inventoryItemId", "level") WHERE "status" = 'OPEN';

ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_exactly_one_target"
  CHECK (("inventoryItemId" IS NULL) <> ("menuItemId" IS NULL));
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_thresholds_valid"
  CHECK ("reorderLevel" >= 0 AND "criticalLevel" >= 0 AND "criticalLevel" <= "reorderLevel"
         AND "costPerUnit" >= 0 AND ("reorderToQty" IS NULL OR "reorderToQty" >= 0));
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_qty_positive" CHECK ("qtyPerPortion" > 0);
ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_portions_nonnegative"
  CHECK ("portionsRemaining" IS NULL OR "portionsRemaining" >= 0);
ALTER TABLE "Restaurant" ADD CONSTRAINT "Restaurant_low_portions_threshold_valid"
  CHECK ("lowPortionsThreshold" >= 0 AND "lowPortionsThreshold" <= 100);

-- Existing switched-off dishes were switched off by a person.
UPDATE "MenuItem" SET "unavailableReason" = 'MANUAL' WHERE "isAvailable" = false;
