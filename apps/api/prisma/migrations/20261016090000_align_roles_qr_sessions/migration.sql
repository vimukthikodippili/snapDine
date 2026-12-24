-- Align UserRole with the Module 1 spec:
--   * MANAGER is removed — managers are RESTAURANT_ADMIN with isOwner=false.
--   * KITCHEN_STAFF is renamed to KITCHEN.
-- Postgres can't drop an enum value in place, so the type is rebuilt and
-- existing rows are mapped across in the USING clause.

-- The partial owner index references "isOwner" only, but drop/recreate it
-- around the column type change to keep the rebuild self-contained.
DROP INDEX IF EXISTS "one_owner_per_restaurant";

ALTER TYPE "UserRole" RENAME TO "UserRole_old";
CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'RESTAURANT_ADMIN', 'WAITER', 'KITCHEN', 'CUSTOMER');

ALTER TABLE "User"
  ALTER COLUMN "role" TYPE "UserRole"
  USING (
    CASE "role"::text
      WHEN 'MANAGER' THEN 'RESTAURANT_ADMIN'
      WHEN 'KITCHEN_STAFF' THEN 'KITCHEN'
      ELSE "role"::text
    END
  )::"UserRole";

DROP TYPE "UserRole_old";

-- Former managers are admins but never owners.
UPDATE "User" SET "isOwner" = false WHERE "role" <> 'RESTAURANT_ADMIN';

CREATE UNIQUE INDEX "one_owner_per_restaurant" ON "User" ("restaurantId") WHERE "isOwner" = true;

-- QR rotation bookkeeping.
ALTER TABLE "RestaurantTable" ADD COLUMN "qrIssuedAt" TIMESTAMP(3);

-- Refresh-session revocation (logout + reuse detection).
ALTER TABLE "Session" ADD COLUMN "revokedAt" TIMESTAMP(3);

-- Review ratings are 1-5.
ALTER TABLE "Review" ADD CONSTRAINT "Review_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
