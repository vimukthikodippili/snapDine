-- CreateEnum
CREATE TYPE "TableActorType" AS ENUM ('STAFF', 'GUEST', 'SYSTEM');

-- AlterTable
ALTER TABLE "RestaurantTable" ADD COLUMN     "assignedWaiterId" TEXT,
ADD COLUMN     "seatingId" TEXT,
ADD COLUMN     "section" TEXT,
ADD COLUMN     "sortOrder" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "TableStatusLog" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "fromStatus" "TableStatus" NOT NULL,
    "toStatus" "TableStatus" NOT NULL,
    "actorType" "TableActorType" NOT NULL,
    "actorUserId" TEXT,
    "reason" TEXT,
    "isOverride" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TableStatusLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TableStatusLog_tableId_createdAt_idx" ON "TableStatusLog"("tableId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "TableStatusLog_restaurantId_createdAt_idx" ON "TableStatusLog"("restaurantId", "createdAt");

-- CreateIndex
CREATE INDEX "RestaurantTable_restaurantId_assignedWaiterId_idx" ON "RestaurantTable"("restaurantId", "assignedWaiterId");

-- AddForeignKey
ALTER TABLE "RestaurantTable" ADD CONSTRAINT "RestaurantTable_assignedWaiterId_fkey" FOREIGN KEY ("assignedWaiterId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableStatusLog" ADD CONSTRAINT "TableStatusLog_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableStatusLog" ADD CONSTRAINT "TableStatusLog_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "RestaurantTable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableStatusLog" ADD CONSTRAINT "TableStatusLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
