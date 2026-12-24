import { Injectable } from '@nestjs/common';
import { Prisma, TableStatus } from '@prisma/client';
import {
  Availability,
  ErrorCode,
  MARKETPLACE_PAGE_MAX,
  MarketplaceCard,
  MarketplaceList,
  MarketplaceProfile,
  MarketplaceQuery,
  MenuPreviewItem,
  OpeningDay,
  RATING_MIN_COUNT,
  RESTAURANT_RATING_MIN_COUNT,
  ReviewPage,
  ReviewSnippet,
  SitemapEntry,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { priceLevel } from './derive';
import { LISTED_SQL, listedWhere } from './listing';
import { HoursRow, availabilityOf, localClock } from './open-hours';
import { SALE_STATUS } from '../orders/order-scopes';

/** Upper bound on candidates considered per search (ample for a city). */
const CANDIDATE_CAP = 2000;
const DEFAULT_PAGE = 24;
const REVIEW_PAGE = 10;

interface CandidateRow {
  id: string;
  slug: string;
  name: string;
  logoKey: string | null;
  coverKey: string | null;
  cuisineTags: string[];
  city: string;
  currency: string;
  timezone: string;
  avg_rating: number | null;
  review_count: number;
  median_price: number | null;
  distance_km: number | null;
  match_rank: number;
  created_at: Date;
}

const encodeCursor = (offset: number) =>
  Buffer.from(`o:${offset}`).toString('base64url');
function decodeCursor(cursor?: string): number {
  if (!cursor) return 0;
  const raw = Buffer.from(cursor, 'base64url').toString();
  const offset = Number(raw.startsWith('o:') ? raw.slice(2) : NaN);
  if (!Number.isInteger(offset) || offset < 0) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'That page link has expired. Please search again.',
      [{ field: 'cursor', message: 'Invalid cursor' }],
    );
  }
  return offset;
}

const ratingOf = (avg: number | null, count: number) =>
  avg !== null && count >= RESTAURANT_RATING_MIN_COUNT
    ? { average: Math.round(avg * 10) / 10, count }
    : null;

// The public marketplace (Module 7). Reads live from each restaurant's own
// profile, menu, tables and reviews — nothing is entered twice. Only counts
// of tables are ever exposed, and reviews are anonymous.
@Injectable()
export class MarketplaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // --- Search ----------------------------------------------------------------------

  async list(q: MarketplaceQuery): Promise<MarketplaceList> {
    const offset = decodeCursor(q.cursor);
    const limit = Math.min(q.limit ?? DEFAULT_PAGE, MARKETPLACE_PAGE_MAX);
    const text = q.query?.trim() || null;
    const like = text ? `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const prefix = text ? `${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const hasPoint = q.lat !== undefined && q.lng !== undefined;

    const distance = hasPoint
      ? Prisma.sql`CASE WHEN r."latitude" IS NULL THEN NULL ELSE
          2 * 6371 * asin(least(1, sqrt(
            power(sin(radians(r."latitude" - ${q.lat}) / 2), 2) +
            cos(radians(${q.lat})) * cos(radians(r."latitude")) *
            power(sin(radians(r."longitude" - ${q.lng}) / 2), 2)
          ))) END`
      : Prisma.sql`NULL::float`;
    const dishMatch = Prisma.sql`EXISTS (
      SELECT 1 FROM "MenuItem" d
      WHERE d."restaurantId" = r."id" AND d."isAvailable" = true AND d."archivedAt" IS NULL
        AND d."name" ILIKE ${like})`;
    const cuisineMatch = Prisma.sql`EXISTS (SELECT 1 FROM unnest(r."cuisineTags") t WHERE t ILIKE ${like})`;
    const rank = like
      ? Prisma.sql`(CASE WHEN r."name" ILIKE ${prefix} THEN 4
                         WHEN r."name" ILIKE ${like} THEN 3
                         WHEN ${cuisineMatch} OR r."city" ILIKE ${like} THEN 2
                         WHEN ${dishMatch} THEN 1 ELSE 0 END)`
      : Prisma.sql`0`;
    const textFilter = like
      ? Prisma.sql`AND (r."name" ILIKE ${like} OR r."city" ILIKE ${like} OR ${cuisineMatch} OR ${dishMatch})`
      : Prisma.empty;

    const rows = await this.prisma.$queryRaw<CandidateRow[]>`
      SELECT r."id", r."slug", r."name", r."logoKey", r."coverKey", r."cuisineTags", r."city",
             r."currency", r."timezone", r."createdAt" AS created_at,
             (SELECT avg(v."rating")::float FROM "Review" v WHERE v."restaurantId" = r."id") AS avg_rating,
             (SELECT count(*)::int FROM "Review" v WHERE v."restaurantId" = r."id") AS review_count,
             (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY m."price")::float
                FROM "MenuItem" m
               WHERE m."restaurantId" = r."id" AND m."isAvailable" = true AND m."archivedAt" IS NULL) AS median_price,
             ${distance} AS distance_km,
             ${rank} AS match_rank
        FROM "Restaurant" r
       WHERE ${LISTED_SQL} ${textFilter}
       LIMIT ${CANDIDATE_CAP}`;

    // Facets reflect the text search but not the cuisine chips themselves,
    // so picking "Italian" doesn't hide the other cuisines to switch to.
    const facetCounts = new Map<string, { tag: string; count: number }>();
    for (const row of rows) {
      for (const tag of new Set(
        row.cuisineTags.map((t) => t.trim()).filter(Boolean),
      )) {
        const key = tag.toLowerCase();
        const entry = facetCounts.get(key) ?? { tag, count: 0 };
        entry.count += 1;
        facetCounts.set(key, entry);
      }
    }

    const availability = await this.availabilityFor(rows);
    const wanted = new Set((q.cuisine ?? []).map((c) => c.toLowerCase()));
    const prices = new Set(q.price ?? []);

    const cards = rows
      .map((row) => this.toCard(row, availability.get(row.id)!))
      .filter((card) => {
        if (
          wanted.size &&
          !card.cuisineTags.some((t) => wanted.has(t.toLowerCase()))
        )
          return false;
        if (q.minRating && (!card.rating || card.rating.average < q.minRating))
          return false;
        if (prices.size && (!card.priceLevel || !prices.has(card.priceLevel)))
          return false;
        if (q.openNow && !card.availability.openNow) return false;
        if (q.available && card.availability.state !== 'AVAILABLE')
          return false;
        return true;
      });

    const byRow = new Map(rows.map((r) => [r.id, r]));
    const ratingKey = (c: MarketplaceCard) =>
      c.rating ? c.rating.average * 1000 + Math.min(c.rating.count, 999) : -1;
    const stateKey = (c: MarketplaceCard) =>
      c.availability.state === 'AVAILABLE' || c.availability.state === 'COUNTER'
        ? 0
        : c.availability.openNow
          ? 1
          : 2;
    cards.sort((a, b) => {
      switch (q.sort) {
        case 'distance':
          return (
            (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
            a.name.localeCompare(b.name)
          );
        case 'rating':
          return ratingKey(b) - ratingKey(a) || a.name.localeCompare(b.name);
        default:
          // Relevance: best text match, then open with tables, then rating, then newest.
          return (
            byRow.get(b.id)!.match_rank - byRow.get(a.id)!.match_rank ||
            stateKey(a) - stateKey(b) ||
            ratingKey(b) - ratingKey(a) ||
            byRow.get(b.id)!.created_at.getTime() -
              byRow.get(a.id)!.created_at.getTime()
          );
      }
    });

    const page = cards.slice(offset, offset + limit);
    return {
      items: page,
      nextCursor:
        offset + limit < cards.length ? encodeCursor(offset + limit) : null,
      total: cards.length,
      facets: {
        cuisines: [...facetCounts.values()]
          .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
          .slice(0, 20),
      },
    };
  }

  // --- Profile ---------------------------------------------------------------------

  async profile(slug: string): Promise<MarketplaceProfile> {
    const restaurant = await this.prisma.restaurant.findFirst({
      where: { slug, ...listedWhere() },
      include: { openingHours: { orderBy: { dayOfWeek: 'asc' } } },
    });
    // Unlisted, suspended or unknown all look the same from outside.
    if (!restaurant) throw this.notFound();
    const id = restaurant.id;
    const since = new Date(Date.now() - 30 * 86_400_000);

    const [
      tables,
      distribution,
      median,
      categories,
      popularRows,
      dishes,
      recent,
    ] = await Promise.all([
      this.tableCounts([id]),
      this.prisma.review.groupBy({
        by: ['rating'],
        where: { restaurantId: id },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<Array<{ median: number | null }>>`
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY "price")::float AS median
          FROM "MenuItem" WHERE "restaurantId" = ${id} AND "isAvailable" = true AND "archivedAt" IS NULL`,
      this.prisma.menuCategory.findMany({
        where: { restaurantId: id, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          name: true,
          _count: {
            select: {
              menuItems: { where: { isAvailable: true, archivedAt: null } },
            },
          },
        },
      }),
      this.prisma.orderItem.groupBy({
        by: ['menuItemId'],
        where: {
          order: {
            restaurantId: id,
            createdAt: { gte: since },
            status: SALE_STATUS,
          },
          menuItem: { isAvailable: true, archivedAt: null },
        },
        _sum: { quantity: true },
        orderBy: { _sum: { quantity: 'desc' } },
        take: 8,
      }),
      this.prisma.menuItem.findMany({
        where: { restaurantId: id, isAvailable: true, archivedAt: null },
        orderBy: [
          { category: { sortOrder: 'asc' } },
          { sortOrder: 'asc' },
          { name: 'asc' },
        ],
        take: 40,
      }),
      this.reviewPage(id),
    ]);

    // Popular = most ordered lately; topped up from the menu's own order.
    const byId = new Map(dishes.map((d) => [d.id, d]));
    const popularIds = popularRows.map((p) => p.menuItemId);
    const missing = popularIds.filter((pid) => !byId.has(pid));
    if (missing.length) {
      const extra = await this.prisma.menuItem.findMany({
        where: { id: { in: missing } },
      });
      extra.forEach((d) => byId.set(d.id, d));
    }
    const ordered = [
      ...popularIds,
      ...dishes.map((d) => d.id).filter((did) => !popularIds.includes(did)),
    ].slice(0, 8);
    const dishRatings = await this.prisma.dishRating.groupBy({
      by: ['menuItemId'],
      where: { menuItemId: { in: ordered } },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const dishRatingOf = new Map(
      dishRatings
        .filter((r) => r._count._all >= RATING_MIN_COUNT)
        .map((r) => [
          r.menuItemId,
          {
            average: Math.round((r._avg.rating ?? 0) * 10) / 10,
            count: r._count._all,
          },
        ]),
    );
    const popular: MenuPreviewItem[] = ordered.map((did) => {
      const d = byId.get(did)!;
      return {
        id: d.id,
        name: d.name,
        description: d.description,
        price: d.price.toFixed(2),
        photoUrl: this.storage.publicUrl(d.photoKey),
        isVegetarian: d.isVegetarian,
        allergens: d.allergens,
        rating: dishRatingOf.get(d.id) ?? null,
      };
    });

    const dist: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    distribution.forEach((g) => {
      if (g.rating >= 1 && g.rating <= 5) dist[g.rating - 1] = g._count._all;
    });
    const reviewCount = dist.reduce((a, b) => a + b, 0);
    const avg = reviewCount
      ? dist.reduce((s, n, i) => s + n * (i + 1), 0) / reviewCount
      : null;
    const rating = ratingOf(avg, reviewCount);
    const dishCount = await this.prisma.menuItem.count({
      where: { restaurantId: id, isAvailable: true, archivedAt: null },
    });

    const { day } = localClock(restaurant.timezone);
    const hours: OpeningDay[] = restaurant.openingHours.map((h) => ({
      dayOfWeek: h.dayOfWeek,
      opensAt: h.opensAt,
      closesAt: h.closesAt,
      isClosed: h.isClosed,
      isToday: h.dayOfWeek === day,
    }));

    return {
      id,
      slug: restaurant.slug,
      name: restaurant.name,
      description: restaurant.description,
      logoUrl: this.storage.publicUrl(restaurant.logoKey),
      coverUrl: this.storage.publicUrl(restaurant.coverKey),
      cuisineTags: restaurant.cuisineTags,
      priceLevel: priceLevel(median[0]?.median ?? null, restaurant.currency),
      currency: restaurant.currency,
      hasWaiterService: restaurant.hasWaiterService,
      phone: restaurant.phone,
      address: {
        line1: restaurant.addressLine1,
        line2: restaurant.addressLine2,
        city: restaurant.city,
        state: restaurant.state,
        postalCode: restaurant.postalCode,
        country: restaurant.country,
      },
      location:
        restaurant.latitude !== null && restaurant.longitude !== null
          ? { lat: restaurant.latitude, lng: restaurant.longitude }
          : null,
      timezone: restaurant.timezone,
      hours,
      availability: availabilityOf(
        restaurant.openingHours,
        restaurant.timezone,
        restaurant.tablesEnabled
          ? (tables.get(id) ?? { available: 0, total: 0 })
          : 'COUNTER',
      ),
      rating: rating ? { ...rating, distribution: dist } : null,
      reviewCount,
      menu: {
        popular,
        categories: categories
          .filter((c) => c._count.menuItems > 0)
          .map((c) => ({ name: c.name, count: c._count.menuItems })),
        dishCount,
      },
      recentReviews: recent.items.slice(0, 5),
      updatedAt: restaurant.updatedAt.toISOString(),
    };
  }

  async reviews(slug: string, cursor?: string): Promise<ReviewPage> {
    const restaurant = await this.prisma.restaurant.findFirst({
      where: { slug, ...listedWhere() },
      select: { id: true },
    });
    if (!restaurant) throw this.notFound();
    return this.reviewPage(restaurant.id, cursor);
  }

  // --- Live availability -------------------------------------------------------------

  async availability(slugs: string[]): Promise<Record<string, Availability>> {
    const unique = [...new Set(slugs)];
    if (!unique.length) return {};
    const restaurants = await this.prisma.restaurant.findMany({
      where: { slug: { in: unique }, ...listedWhere() },
      select: { id: true, slug: true, timezone: true },
    });
    const live = await this.availabilityFor(restaurants);
    // Unlisted slugs are simply absent — never "suspended" or similar.
    return Object.fromEntries(
      restaurants.map((r) => [r.slug, live.get(r.id)!]),
    );
  }

  async sitemap(): Promise<SitemapEntry[]> {
    const rows = await this.prisma.restaurant.findMany({
      where: listedWhere(),
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 5000,
    });
    return rows.map((r) => ({
      slug: r.slug,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  // --- Helpers ---------------------------------------------------------------------

  private toCard(
    row: CandidateRow,
    availability: Availability,
  ): MarketplaceCard {
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      logoUrl: this.storage.publicUrl(row.logoKey),
      coverUrl: this.storage.publicUrl(row.coverKey),
      cuisineTags: row.cuisineTags,
      city: row.city,
      rating: ratingOf(row.avg_rating, row.review_count),
      priceLevel: priceLevel(row.median_price, row.currency),
      currency: row.currency,
      distanceKm:
        row.distance_km === null ? null : Math.round(row.distance_km * 10) / 10,
      availability,
    };
  }

  /** Counts of AVAILABLE / all tables per restaurant (one grouped query). */
  private async tableCounts(ids: string[]) {
    const groups = ids.length
      ? await this.prisma.restaurantTable.groupBy({
          by: ['restaurantId', 'status'],
          where: { restaurantId: { in: ids } },
          _count: { _all: true },
        })
      : [];
    const counts = new Map<string, { available: number; total: number }>();
    for (const g of groups) {
      const c = counts.get(g.restaurantId) ?? { available: 0, total: 0 };
      c.total += g._count._all;
      if (g.status === TableStatus.AVAILABLE) c.available += g._count._all;
      counts.set(g.restaurantId, c);
    }
    return counts;
  }

  private async availabilityFor(
    restaurants: Array<{ id: string; timezone: string }>,
  ) {
    const ids = restaurants.map((r) => r.id);
    const [tables, hours, counterOnly] = await Promise.all([
      this.tableCounts(ids),
      ids.length
        ? this.prisma.openingHours.findMany({
            where: { restaurantId: { in: ids } },
          })
        : Promise.resolve([]),
      ids.length
        ? this.prisma.restaurant.findMany({
            where: { id: { in: ids }, tablesEnabled: false },
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);
    const counter = new Set(counterOnly.map((r) => r.id));
    const hoursBy = new Map<string, HoursRow[]>();
    hours.forEach((h) =>
      hoursBy.set(h.restaurantId, [...(hoursBy.get(h.restaurantId) ?? []), h]),
    );
    const now = new Date();
    return new Map(
      restaurants.map((r) => [
        r.id,
        availabilityOf(
          hoursBy.get(r.id) ?? [],
          r.timezone,
          counter.has(r.id)
            ? 'COUNTER'
            : (tables.get(r.id) ?? { available: 0, total: 0 }),
          now,
        ),
      ]),
    );
  }

  /** Newest first, keyset-paged on (createdAt, id). Anonymous by design. */
  private async reviewPage(
    restaurantId: string,
    cursor?: string,
  ): Promise<ReviewPage> {
    let after: { createdAt: Date; id: string } | null = null;
    if (cursor) {
      const [ts, rid] = Buffer.from(cursor, 'base64url').toString().split('|');
      const date = new Date(Number(ts));
      if (!rid || Number.isNaN(date.getTime())) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          'That page link has expired.',
          [{ field: 'cursor', message: 'Invalid cursor' }],
        );
      }
      after = { createdAt: date, id: rid };
    }
    const rows = await this.prisma.review.findMany({
      where: {
        restaurantId,
        ...(after
          ? {
              OR: [
                { createdAt: { lt: after.createdAt } },
                { createdAt: after.createdAt, id: { lt: after.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: REVIEW_PAGE + 1,
      select: {
        id: true,
        rating: true,
        comment: true,
        createdAt: true,
        dishes: {
          select: { rating: true, menuItem: { select: { name: true } } },
        },
      },
    });
    const items: ReviewSnippet[] = rows.slice(0, REVIEW_PAGE).map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      createdAt: r.createdAt.toISOString(),
      dishes: r.dishes.map((d) => ({
        name: d.menuItem.name,
        rating: d.rating,
      })),
    }));
    const last = rows[REVIEW_PAGE - 1];
    return {
      items,
      nextCursor:
        rows.length > REVIEW_PAGE && last
          ? Buffer.from(`${last.createdAt.getTime()}|${last.id}`).toString(
              'base64url',
            )
          : null,
    };
  }

  private notFound() {
    return AppException.notFound(
      ErrorCode.RESTAURANT_NOT_FOUND,
      'We couldn’t find that restaurant.',
    );
  }
}
