-- CreateEnum
CREATE TYPE "BillingStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "BillingActorType" AS ENUM ('SYSTEM', 'WEBHOOK', 'SUPER_ADMIN', 'OWNER');

-- CreateEnum
CREATE TYPE "BillingInvoiceStatus" AS ENUM ('PAID', 'FAILED', 'PENDING');

-- CreateEnum
CREATE TYPE "PlanCode" AS ENUM ('TRIAL', 'BASIC', 'PRO');

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "billingCustomerId" TEXT,
ADD COLUMN     "billingEventAt" TIMESTAMP(3),
ADD COLUMN     "billingInterval" "BillingInterval",
ADD COLUMN     "billingStatus" "BillingStatus" NOT NULL DEFAULT 'TRIALING',
ADD COLUMN     "billingSubscriptionId" TEXT,
ADD COLUMN     "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "currentPeriodEnd" TIMESTAMP(3),
ADD COLUMN     "graceEndsAt" TIMESTAMP(3),
ADD COLUMN     "subscriptionPlanId" TEXT NOT NULL DEFAULT 'plan_trial',
ADD COLUMN     "trialEndsAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SubscriptionPlan" (
    "id" TEXT NOT NULL,
    "code" "PlanCode" NOT NULL,
    "name" TEXT NOT NULL,
    "priceMonthly" DECIMAL(10,2) NOT NULL,
    "priceYearly" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "maxTables" INTEGER NOT NULL,
    "maxStaff" INTEGER NOT NULL,
    "marketplaceListing" BOOLEAN NOT NULL DEFAULT true,
    "providerPlanIdMonthly" TEXT,
    "providerPlanIdYearly" TEXT,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingInvoice" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "providerInvoiceId" TEXT NOT NULL,
    "number" TEXT,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "BillingInvoiceStatus" NOT NULL,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "hostedUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingEvent" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "actorType" "BillingActorType" NOT NULL,
    "actorUserId" TEXT,
    "action" TEXT NOT NULL,
    "fromStatus" "BillingStatus",
    "toStatus" "BillingStatus",
    "reason" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPlan_code_key" ON "SubscriptionPlan"("code");

-- CreateIndex
CREATE UNIQUE INDEX "BillingInvoice_providerInvoiceId_key" ON "BillingInvoice"("providerInvoiceId");

-- CreateIndex
CREATE INDEX "BillingInvoice_restaurantId_createdAt_idx" ON "BillingInvoice"("restaurantId", "createdAt");

-- CreateIndex
CREATE INDEX "BillingEvent_restaurantId_createdAt_idx" ON "BillingEvent"("restaurantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Restaurant_billingSubscriptionId_key" ON "Restaurant"("billingSubscriptionId");

-- CreateIndex
CREATE INDEX "Restaurant_billingStatus_graceEndsAt_idx" ON "Restaurant"("billingStatus", "graceEndsAt");

-- CreateIndex
CREATE INDEX "Restaurant_billingStatus_trialEndsAt_idx" ON "Restaurant"("billingStatus", "trialEndsAt");

-- Module 9 data: the plans (fixed ids — Restaurant.subscriptionPlanId
-- defaults to 'plan_trial'). Prices in INR; TRIAL is internal (Pro limits).
INSERT INTO "SubscriptionPlan" ("id", "code", "name", "priceMonthly", "priceYearly", "currency", "maxTables", "maxStaff", "marketplaceListing", "isPublic", "sortOrder", "updatedAt") VALUES
  ('plan_trial', 'TRIAL', 'Free trial', 0, 0, 'INR', 50, 25, true, false, 0, CURRENT_TIMESTAMP),
  ('plan_basic', 'BASIC', 'Basic', 999, 9990, 'INR', 10, 5, false, true, 1, CURRENT_TIMESTAMP),
  ('plan_pro', 'PRO', 'Pro', 2499, 24990, 'INR', 50, 25, true, true, 2, CURRENT_TIMESTAMP);

-- Every existing restaurant starts a fresh 14-day trial.
UPDATE "Restaurant" SET "trialEndsAt" = CURRENT_TIMESTAMP + INTERVAL '14 days';

ALTER TABLE "SubscriptionPlan"
  ADD CONSTRAINT "SubscriptionPlan_prices_check" CHECK ("priceMonthly" >= 0 AND "priceYearly" >= 0),
  ADD CONSTRAINT "SubscriptionPlan_limits_check" CHECK ("maxTables" > 0 AND "maxStaff" > 0);

-- A PAST_DUE restaurant always knows when its grace period ends.
ALTER TABLE "Restaurant"
  ADD CONSTRAINT "Restaurant_past_due_grace_check" CHECK ("billingStatus" <> 'PAST_DUE' OR "graceEndsAt" IS NOT NULL);

-- AddForeignKey
ALTER TABLE "Restaurant" ADD CONSTRAINT "Restaurant_subscriptionPlanId_fkey" FOREIGN KEY ("subscriptionPlanId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingInvoice" ADD CONSTRAINT "BillingInvoice_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingEvent" ADD CONSTRAINT "BillingEvent_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingEvent" ADD CONSTRAINT "BillingEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

