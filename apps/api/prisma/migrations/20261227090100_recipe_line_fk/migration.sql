-- DropForeignKey
ALTER TABLE "RecipeLine" DROP CONSTRAINT "RecipeLine_inventoryItemId_fkey";

-- AddForeignKey
ALTER TABLE "RecipeLine" ADD CONSTRAINT "RecipeLine_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

