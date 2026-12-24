import { Injectable } from '@nestjs/common';
import { OpeningHours, Prisma, Restaurant } from '@prisma/client';
import {
  ApiErrorDetail,
  AuditCategory,
  BusinessType,
  ErrorCode,
  OpeningHoursDay,
  RestaurantSettings,
  SoldOutDisplay,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { diffFields } from '../audit/lib/diff';
import { StorageService } from '../storage/storage.service';
import {
  OpeningHoursDayDto,
  UpdateRestaurantDto,
} from './dto/update-restaurant.dto';

// Shown (not stored) until the owner saves their real hours.
const DEFAULT_HOURS: OpeningHoursDay[] = Array.from(
  { length: 7 },
  (_, day) => ({
    dayOfWeek: day,
    opensAt: '09:00',
    closesAt: '22:00',
    isClosed: false,
  }),
);

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

// The restaurant profile edited on /admin/settings — also exactly what the
// Marketplace (Module 7) reads to render the public page.
@Injectable()
export class RestaurantSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  async get(restaurantId: string): Promise<RestaurantSettings> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      include: { openingHours: { orderBy: { dayOfWeek: 'asc' } } },
    });
    if (!restaurant) {
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found.',
      );
    }
    const dishes = await this.prisma.menuItem.count({
      where: { restaurantId, isAvailable: true, archivedAt: null },
    });
    return this.toSettings(restaurant, restaurant.openingHours, dishes > 0);
  }

  async update(
    restaurantId: string,
    dto: UpdateRestaurantDto,
  ): Promise<RestaurantSettings> {
    const current = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { logoKey: true, coverKey: true },
    });
    if (!current) {
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found.',
      );
    }
    if (dto.openingHours) this.assertValidWeek(dto.openingHours);

    const logoChanged =
      dto.logoKey !== undefined && dto.logoKey !== current.logoKey;
    if (logoChanged && dto.logoKey) {
      await this.storage.assertUploaded(restaurantId, 'logo', dto.logoKey);
    }
    const coverChanged =
      dto.coverKey !== undefined && dto.coverKey !== current.coverKey;
    if (coverChanged && dto.coverKey) {
      await this.storage.assertUploaded(restaurantId, 'cover', dto.coverKey);
    }
    // A pin is both coordinates or none (the DB enforces it too).
    if (
      (dto.latitude === undefined) !== (dto.longitude === undefined) ||
      (dto.latitude === null) !== (dto.longitude === null)
    ) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Set both latitude and longitude, or clear both.',
        [
          {
            field:
              dto.latitude === undefined || dto.latitude === null
                ? 'latitude'
                : 'longitude',
            message: 'Latitude and longitude go together',
          },
        ],
      );
    }

    const { openingHours, ...fields } = dto;
    const data: Prisma.RestaurantUpdateInput = {
      ...fields,
      ...(dto.description !== undefined
        ? { description: dto.description || null }
        : {}),
      ...(dto.country ? { country: dto.country.toUpperCase() } : {}),
      ...(dto.taxRatePercent !== undefined
        ? { taxRatePercent: new Prisma.Decimal(dto.taxRatePercent) }
        : {}),
      ...(dto.serviceChargePercent !== undefined
        ? { serviceChargePercent: new Prisma.Decimal(dto.serviceChargePercent) }
        : {}),
    };

    await this.prisma.$transaction(async (tx) => {
      const before = await tx.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
      });
      const after = await tx.restaurant.update({
        where: { id: restaurantId },
        data,
      });
      // Tax and service charge changes are CRITICAL (see TRACKED_MODELS).
      await this.audit.change(tx, { model: 'Restaurant', before, after });
      if (openingHours) {
        const oldWeek = await tx.openingHours.findMany({
          where: { restaurantId },
          orderBy: { dayOfWeek: 'asc' },
        });
        // Replace the week atomically: a half-written week is never visible.
        await tx.openingHours.deleteMany({ where: { restaurantId } });
        await tx.openingHours.createMany({
          data: openingHours.map((day) => ({ restaurantId, ...day })),
        });
        const week = (rows: OpeningHoursDay[]) =>
          [...rows]
            .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
            .map((d) => (d.isClosed ? 'closed' : `${d.opensAt}-${d.closesAt}`));
        const changes = diffFields(
          { week: week(oldWeek.length ? oldWeek : DEFAULT_HOURS) },
          { week: week(openingHours) },
        );
        if (Object.keys(changes).length) {
          await this.audit.record(
            {
              category: AuditCategory.SETTINGS,
              action: 'settings.hours.updated',
              restaurantId,
              entity: {
                type: 'Restaurant',
                id: restaurantId,
                label: after.name,
              },
              changes,
            },
            { db: tx },
          );
        }
      }
    });

    if (logoChanged) await this.storage.deleteQuietly(current.logoKey);
    if (coverChanged) await this.storage.deleteQuietly(current.coverKey);
    return this.get(restaurantId);
  }

  private assertValidWeek(days: OpeningHoursDayDto[]) {
    const details: ApiErrorDetail[] = [];
    const seen = new Set<number>();
    days.forEach((day, index) => {
      if (seen.has(day.dayOfWeek)) {
        details.push({
          field: `openingHours.${index}.dayOfWeek`,
          message: 'Each day must appear once',
        });
      }
      seen.add(day.dayOfWeek);
      if (!day.isClosed && minutes(day.opensAt) >= minutes(day.closesAt)) {
        details.push({
          field: `openingHours.${index}.closesAt`,
          message: 'Closing time must be after opening time',
        });
      }
    });
    if (details.length) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Please check the opening hours.',
        details,
      );
    }
  }

  private toSettings(
    restaurant: Restaurant,
    hours: OpeningHours[],
    hasMenu: boolean,
  ): RestaurantSettings {
    return {
      id: restaurant.id,
      name: restaurant.name,
      slug: restaurant.slug,
      description: restaurant.description,
      logoKey: restaurant.logoKey,
      logoUrl: this.storage.publicUrl(restaurant.logoKey),
      cuisineTags: restaurant.cuisineTags,
      phone: restaurant.phone,
      addressLine1: restaurant.addressLine1,
      addressLine2: restaurant.addressLine2,
      city: restaurant.city,
      state: restaurant.state,
      postalCode: restaurant.postalCode,
      country: restaurant.country,
      timezone: restaurant.timezone,
      currency: restaurant.currency,
      taxRatePercent: restaurant.taxRatePercent.toFixed(2),
      serviceChargePercent: restaurant.serviceChargePercent.toFixed(2),
      tippingEnabled: restaurant.tippingEnabled,
      hasWaiterService: restaurant.hasWaiterService,
      openingHours: hours.length
        ? hours.map(({ dayOfWeek, opensAt, closesAt, isClosed }) => ({
            dayOfWeek,
            opensAt,
            closesAt,
            isClosed,
          }))
        : DEFAULT_HOURS,
      coverKey: restaurant.coverKey,
      coverUrl: this.storage.publicUrl(restaurant.coverKey),
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
      marketplaceListed: restaurant.marketplaceListed,
      soldOutDisplay: restaurant.soldOutDisplay as SoldOutDisplay,
      lowPortionsThreshold: restaurant.lowPortionsThreshold,
      businessType: restaurant.businessType as BusinessType,
      tablesEnabled: restaurant.tablesEnabled,
      kitchenEnabled: restaurant.kitchenEnabled,
      qrOrderingEnabled: restaurant.qrOrderingEnabled,
      marketplaceReadiness: {
        hasMenu,
        hasLocation: restaurant.latitude !== null,
        hasCover: !!restaurant.coverKey,
        hasHours: hours.length > 0,
      },
    };
  }
}
