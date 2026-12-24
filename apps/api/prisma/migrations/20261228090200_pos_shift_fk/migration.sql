-- DropForeignKey
ALTER TABLE "PosShift" DROP CONSTRAINT "PosShift_cashierId_fkey";

-- DropForeignKey
ALTER TABLE "PosShift" DROP CONSTRAINT "PosShift_registerId_fkey";

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "Register"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

