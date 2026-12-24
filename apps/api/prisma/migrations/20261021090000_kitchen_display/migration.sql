-- Module 4: Kitchen Display System.

-- The spec's term is "Accepted". RENAME VALUE keeps every existing row
-- (Prisma's default would drop and recreate the type).
ALTER TYPE "OrderStatus" RENAME VALUE 'CONFIRMED' TO 'ACCEPTED';

CREATE TYPE "RejectionReason" AS ENUM ('OUT_OF_STOCK', 'KITCHEN_CLOSING', 'TOO_BUSY', 'OTHER');

ALTER TABLE "Order"
  ADD COLUMN "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "cookMinutes" INTEGER,
  ADD COLUMN "estimatedReadyAt" TIMESTAMP(3),
  ADD COLUMN "acceptedAt" TIMESTAMP(3),
  ADD COLUMN "readyAt" TIMESTAMP(3),
  ADD COLUMN "servedAt" TIMESTAMP(3),
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "rejectionReason" "RejectionReason",
  ADD COLUMN "rejectionNote" TEXT;

-- Existing orders: their last status change is best approximated by updatedAt.
UPDATE "Order" SET "statusChangedAt" = "updatedAt";

ALTER TABLE "Order" ADD CONSTRAINT "Order_cook_minutes_range"
  CHECK ("cookMinutes" IS NULL OR "cookMinutes" BETWEEN 1 AND 180);

CREATE TABLE "OrderStatusLog" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "fromStatus" "OrderStatus" NOT NULL,
    "toStatus" "OrderStatus" NOT NULL,
    "actorType" "TableActorType" NOT NULL,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderStatusLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OrderStatusLog_orderId_createdAt_idx" ON "OrderStatusLog"("orderId", "createdAt");
CREATE INDEX "OrderStatusLog_restaurantId_createdAt_idx" ON "OrderStatusLog"("restaurantId", "createdAt");

ALTER TABLE "OrderStatusLog" ADD CONSTRAINT "OrderStatusLog_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrderStatusLog" ADD CONSTRAINT "OrderStatusLog_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrderStatusLog" ADD CONSTRAINT "OrderStatusLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
