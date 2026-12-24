import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  AVAILABILITY_SLUGS_MAX,
  ErrorCode,
  MARKETPLACE_PAGE_MAX,
  MARKETPLACE_SORTS,
  MarketplaceSort,
  PriceLevel,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { Public } from '../auth/decorators/public.decorator';
import { MarketplaceService } from './marketplace.service';

/** "a,b" or ?x=a&x=b → ["a","b"] (trimmed, empties dropped). */
const toList = ({ value }: { value: unknown }) =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value])
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim())
    .filter(Boolean);
const toBool = ({ value }: { value: unknown }) =>
  value === undefined
    ? undefined
    : value === true || value === 'true' || value === '1';

export class MarketplaceQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  query?: string;

  @IsOptional()
  @Transform(toList)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  cuisine?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  minRating?: number;

  @IsOptional()
  @Transform(({ value }) => toList({ value }).map(Number))
  @ArrayMaxSize(3)
  @IsIn([1, 2, 3], { each: true })
  price?: PriceLevel[];

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  openNow?: boolean;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  available?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @IsOptional()
  @IsIn(MARKETPLACE_SORTS)
  sort?: MarketplaceSort;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MARKETPLACE_PAGE_MAX)
  limit?: number;
}

export class AvailabilityQueryDto {
  @Transform(toList)
  @ArrayMaxSize(AVAILABILITY_SLUGS_MAX)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  slugs: string[] = [];
}

export class ReviewsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;
}

// The public storefront (Module 7). No auth; browsers and CDNs may cache
// briefly — the data is public and changes within seconds, not instantly.
@ApiTags('public')
@Public()
@Throttle({ default: { limit: 60, ttl: 60_000 } })
@Controller('public')
export class MarketplaceController {
  constructor(private readonly marketplace: MarketplaceService) {}

  @Get('restaurants')
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
  list(@Query() q: MarketplaceQueryDto) {
    if ((q.lat === undefined) !== (q.lng === undefined)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Send both lat and lng to search near you.',
        [
          {
            field: q.lat === undefined ? 'lat' : 'lng',
            message: 'lat and lng go together',
          },
        ],
      );
    }
    if (q.sort === 'distance' && q.lat === undefined) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Share your location to sort by distance.',
        [{ field: 'sort', message: 'Distance sort needs lat and lng' }],
      );
    }
    return this.marketplace.list(q);
  }

  // Declared before :slug so "sitemap" is never taken for a restaurant.
  @Get('restaurants/sitemap')
  @Header('Cache-Control', 'public, max-age=300')
  sitemap() {
    return this.marketplace.sitemap();
  }

  @Get('restaurants/:slug')
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
  profile(@Param('slug') slug: string) {
    return this.marketplace.profile(slug);
  }

  @Get('restaurants/:slug/reviews')
  @Header('Cache-Control', 'public, max-age=60')
  reviews(@Param('slug') slug: string, @Query() q: ReviewsQueryDto) {
    return this.marketplace.reviews(slug, q.cursor);
  }

  // Polled by the cards on screen; light and short-lived.
  @Get('availability')
  @Header('Cache-Control', 'public, max-age=10')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  availability(@Query() q: AvailabilityQueryDto) {
    return this.marketplace.availability(q.slugs);
  }
}
