-- Module 11 (B2): pay-at-counter orders from the counter QR.
ALTER TABLE "Order" ADD COLUMN "clientRef" TEXT;
ALTER TABLE "Order" ADD COLUMN "customerName" TEXT;

CREATE UNIQUE INDEX "Order_restaurantId_clientRef_key" ON "Order"("restaurantId", "clientRef");
CREATE INDEX "Order_restaurantId_counterCode_idx" ON "Order"("restaurantId", "counterCode");

-- Unpaid counter orders are swept by the expiry job.
CREATE INDEX "Order_pending_expiry_idx" ON "Order"("expiresAt") WHERE status = 'PENDING_PAYMENT';
