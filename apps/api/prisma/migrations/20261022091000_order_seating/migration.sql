-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "seatingId" TEXT;

-- CreateIndex
CREATE INDEX "Order_tableId_seatingId_idx" ON "Order"("tableId", "seatingId");


-- Backfill: unpaid orders on tables seated right now belong to that party.
UPDATE "Order" o SET "seatingId" = t."seatingId"
FROM "RestaurantTable" t
WHERE o."tableId" = t."id"
  AND t."seatingId" IS NOT NULL
  AND o."status" NOT IN ('BILLED', 'CANCELLED')
  AND o."createdAt" >= (
    SELECT COALESCE(MAX(l."createdAt"), '-infinity')
    FROM "TableStatusLog" l
    WHERE l."tableId" = t."id"
      AND l."fromStatus" IN ('AVAILABLE', 'CLEANING')
  );
