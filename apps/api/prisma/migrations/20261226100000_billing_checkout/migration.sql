-- CreateEnum
CREATE TYPE "BillingCheckoutStatus" AS ENUM ('CREATED', 'AUTHORIZED', 'ABANDONED');

-- CreateTable
CREATE TABLE "BillingCheckout" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "providerSubscriptionId" TEXT,
    "status" "BillingCheckoutStatus" NOT NULL DEFAULT 'CREATED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingCheckout_providerSubscriptionId_key" ON "BillingCheckout"("providerSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingCheckout_restaurantId_idempotencyKey_key" ON "BillingCheckout"("restaurantId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "BillingCheckout" ADD CONSTRAINT "BillingCheckout_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

