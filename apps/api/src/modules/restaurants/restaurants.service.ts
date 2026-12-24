import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Restaurant } from '@prisma/client';
import { randomBytes } from 'crypto';
import { ErrorCode, TRIAL_DAYS_DEFAULT } from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';

type Db = PrismaService | Prisma.TransactionClient;

export function slugify(input: string): string {
  return (
    input
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'restaurant'
  );
}

@Injectable()
export class RestaurantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  // Accepts a transaction client so registration can create the restaurant
  // and its owner atomically. The slug is resolved *before* the insert:
  // inside a Postgres transaction a failed insert aborts the whole
  // transaction, so "insert, catch P2002, retry" isn't an option there.
  async create(
    dto: CreateRestaurantDto,
    db: Db = this.prisma,
  ): Promise<Restaurant> {
    const slug = await this.resolveAvailableSlug(dto.slug ?? dto.name, db);
    return db.restaurant.create({
      data: {
        name: dto.name,
        slug,
        cuisineTags: dto.cuisineTags ?? [],
        addressLine1: dto.addressLine1,
        addressLine2: dto.addressLine2,
        city: dto.city,
        state: dto.state,
        postalCode: dto.postalCode,
        country: dto.country?.toUpperCase(),
        hasWaiterService: dto.hasWaiterService ?? true,
        // Module 9: every new restaurant starts a no-card free trial on the
        // (internal) trial plan — the column default.
        trialEndsAt: new Date(
          Date.now() +
            Number(this.config.get('TRIAL_DAYS') ?? TRIAL_DAYS_DEFAULT) *
              86_400_000,
        ),
      },
    });
  }

  async findById(id: string): Promise<Restaurant> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id },
    });
    if (!restaurant) {
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found.',
      );
    }
    return restaurant;
  }

  private async resolveAvailableSlug(source: string, db: Db): Promise<string> {
    const base = slugify(source);
    if (!(await db.restaurant.findUnique({ where: { slug: base } }))) {
      return base;
    }
    // Random suffix rather than -2/-3 counting: no extra queries, and no
    // two concurrent signups compute the same "next" number.
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = `${base}-${randomBytes(3).toString('hex')}`;
      if (!(await db.restaurant.findUnique({ where: { slug: candidate } }))) {
        return candidate;
      }
    }
    throw AppException.conflict(
      ErrorCode.RESOURCE_CONFLICT,
      'Could not generate a unique restaurant URL. Please try a different name.',
    );
  }
}
