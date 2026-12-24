-- Module 11: frozen totals of a paid register sale.
ALTER TABLE "Order" ADD COLUMN "totalsSnapshot" JSONB;

-- One hidden "Quick sale" helper item per restaurant.
CREATE UNIQUE INDEX "MenuItem_one_system_item" ON "MenuItem"("restaurantId") WHERE "isSystem";
