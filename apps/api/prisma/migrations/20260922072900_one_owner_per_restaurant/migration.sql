-- Enforces "exactly one isOwner=true User per restaurant". A plain Prisma
-- unique constraint can't express this (it's a partial index, not
-- expressible in schema.prisma syntax), so it's added here by hand. The
-- application layer (UsersService.createStaffUser) also enforces this
-- transactionally as defense in depth.
CREATE UNIQUE INDEX "one_owner_per_restaurant" ON "User" ("restaurantId") WHERE "isOwner" = true;
