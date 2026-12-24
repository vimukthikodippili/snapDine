-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "coverKey" TEXT,
ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "longitude" DOUBLE PRECISION,
ADD COLUMN     "marketplaceListed" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "Restaurant_isActive_marketplaceListed_idx" ON "Restaurant"("isActive", "marketplaceListed");


-- A pin is both coordinates or neither, and always on the globe.
ALTER TABLE "Restaurant" ADD CONSTRAINT "Restaurant_location_check" CHECK (
  ("latitude" IS NULL AND "longitude" IS NULL) OR
  ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
);
