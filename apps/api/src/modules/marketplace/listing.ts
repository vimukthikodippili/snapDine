import { Prisma } from '@prisma/client';

// THE rule for "is this restaurant on the public marketplace?" — used by the
// list, the profile, live availability and the sitemap, so they can never
// disagree. Module 7: active, not opted out, and something to show (an
// orderable dish). Module 9: a subscription that allows ordering (trial,
// active, or past due within its grace period) on a plan that includes the
// marketplace — a suspended restaurant disappears with no manual delisting.

export function listedWhere(): Prisma.RestaurantWhereInput {
  return {
    isActive: true,
    marketplaceListed: true,
    menuItems: { some: { isAvailable: true, archivedAt: null } },
    subscriptionPlan: { marketplaceListing: true },
    // Nested in AND so a caller spreading its own OR can't clobber it.
    AND: [
      {
        OR: [
          { billingStatus: 'ACTIVE' },
          {
            billingStatus: 'TRIALING',
            OR: [{ trialEndsAt: null }, { trialEndsAt: { gt: new Date() } }],
          },
          { billingStatus: 'PAST_DUE', graceEndsAt: { gt: new Date() } },
        ],
      },
    ],
  };
}

/** The same rule for raw SQL over `"Restaurant" r`. */
export const LISTED_SQL = Prisma.sql`
  r."isActive" = true
  AND r."marketplaceListed" = true
  AND (
    r."billingStatus" = 'ACTIVE'
    OR (r."billingStatus" = 'TRIALING' AND (r."trialEndsAt" IS NULL OR r."trialEndsAt" > now()))
    OR (r."billingStatus" = 'PAST_DUE' AND r."graceEndsAt" > now())
  )
  AND EXISTS (
    SELECT 1 FROM "SubscriptionPlan" p
    WHERE p."id" = r."subscriptionPlanId" AND p."marketplaceListing" = true
  )
  AND EXISTS (
    SELECT 1 FROM "MenuItem" m
    WHERE m."restaurantId" = r."id" AND m."isAvailable" = true AND m."archivedAt" IS NULL
  )`;
