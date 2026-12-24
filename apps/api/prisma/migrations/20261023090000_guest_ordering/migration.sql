-- CreateEnum
CREATE TYPE "PaymentProvider" AS ENUM ('MANUAL', 'TEST', 'STRIPE', 'RAZORPAY');

-- CreateEnum
CREATE TYPE "PaymentShareKind" AS ENUM ('FULL', 'EQUAL_SHARE', 'MY_ITEMS');

-- CreateEnum
CREATE TYPE "TableCallReason" AS ENUM ('WAITER', 'BILL', 'HELP');

-- CreateEnum
CREATE TYPE "TableCallStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- DropForeignKey
ALTER TABLE "Review" DROP CONSTRAINT "Review_orderId_fkey";

-- DropIndex
DROP INDEX "Review_orderId_key";

-- DropIndex
DROP INDEX "Review_restaurantId_idx";

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "clientSecret" TEXT,
ADD COLUMN     "coveredOrderIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "failureReason" TEXT,
ADD COLUMN     "guestSessionId" TEXT,
ADD COLUMN     "provider" "PaymentProvider" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "seatingId" TEXT,
ADD COLUMN     "shareKind" "PaymentShareKind" NOT NULL DEFAULT 'FULL',
ADD COLUMN     "tipAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "guestSessionId" TEXT,
ADD COLUMN     "seatingId" TEXT,
ALTER COLUMN "orderId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "DishRating" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DishRating_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillSplit" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "seatingId" TEXT NOT NULL,
    "parts" INTEGER NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillSplit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TableCall" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "seatingId" TEXT,
    "reason" "TableCallReason" NOT NULL DEFAULT 'WAITER',
    "status" "TableCallStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedById" TEXT,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "TableCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DishRating_menuItemId_idx" ON "DishRating"("menuItemId");

-- CreateIndex
CREATE UNIQUE INDEX "DishRating_reviewId_menuItemId_key" ON "DishRating"("reviewId", "menuItemId");

-- CreateIndex
CREATE UNIQUE INDEX "BillSplit_seatingId_key" ON "BillSplit"("seatingId");

-- CreateIndex
CREATE INDEX "TableCall_restaurantId_status_idx" ON "TableCall"("restaurantId", "status");

-- CreateIndex
CREATE INDEX "TableCall_tableId_createdAt_idx" ON "TableCall"("tableId", "createdAt");

-- CreateIndex
CREATE INDEX "Payment_tableId_seatingId_idx" ON "Payment"("tableId", "seatingId");

-- CreateIndex
CREATE INDEX "Review_restaurantId_createdAt_idx" ON "Review"("restaurantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Review_restaurantId_seatingId_guestSessionId_key" ON "Review"("restaurantId", "seatingId", "guestSessionId");

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DishRating" ADD CONSTRAINT "DishRating_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DishRating" ADD CONSTRAINT "DishRating_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillSplit" ADD CONSTRAINT "BillSplit_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableCall" ADD CONSTRAINT "TableCall_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableCall" ADD CONSTRAINT "TableCall_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "RestaurantTable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableCall" ADD CONSTRAINT "TableCall_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Existing (waiter-taken) payments belong to their order's party.
UPDATE "Payment" p SET "seatingId" = o."seatingId" FROM "Order" o WHERE o."id" = p."orderId" AND p."seatingId" IS NULL;

-- Ratings are 1-5; a split has 2-20 shares; money is never negative.
ALTER TABLE "DishRating" ADD CONSTRAINT "DishRating_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "BillSplit" ADD CONSTRAINT "BillSplit_parts_range" CHECK ("parts" BETWEEN 2 AND 20);
ALTER TABLE "BillSplit" ADD CONSTRAINT "BillSplit_amount_check" CHECK ("amount" >= 0);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_tip_check" CHECK ("tipAmount" >= 0);

-- At most one open (OPEN / ACKNOWLEDGED) waiter call per table.
CREATE UNIQUE INDEX "TableCall_one_open_per_table" ON "TableCall"("tableId") WHERE "status" IN ('OPEN', 'ACKNOWLEDGED');
