import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsIn,
  IsInt,
  IsISO31661Alpha2,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { SUPPORTED_CURRENCIES } from '@snapdine/types';
import { IsPercent, IsTimeZone } from '../../../common/validation/validators';
import { trimString } from '../../users/dto/create-staff-user.dto';

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
const HH_MM_OR_MIDNIGHT = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const nullable = (_: unknown, value: unknown) =>
  value !== null && value !== undefined;

export class OpeningHoursDayDto {
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek!: number;

  @Matches(HH_MM, { message: 'opensAt must be a time like 09:00' })
  opensAt!: string;

  @Matches(HH_MM_OR_MIDNIGHT, {
    message: 'closesAt must be a time like 22:30 (or 24:00)',
  })
  closesAt!: string;

  @IsBoolean()
  isClosed!: boolean;
}

// PATCH semantics: omitted = unchanged; nullable fields accept null to clear.
// The slug is deliberately not editable — marketplace links must stay stable.
export class UpdateRestaurantDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ValidateIf(nullable)
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  description?: string | null;

  /** Key from POST /admin/uploads (purpose "logo"); null removes the logo. */
  @ValidateIf(nullable)
  @IsString()
  @MaxLength(200)
  logoKey?: string | null;

  // --- Module 7: marketplace ------------------------------------------------

  /** Hero banner: key from POST /admin/uploads (purpose "cover"); null removes it. */
  @ValidateIf(nullable)
  @IsString()
  @MaxLength(200)
  coverKey?: string | null;

  /** Map pin. Send both or neither; null clears the pin. */
  @ValidateIf(nullable)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  @ValidateIf(nullable)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  @IsOptional()
  @IsBoolean()
  marketplaceListed?: boolean;

  // --- Module 10: inventory on the guest menu ---
  @IsOptional()
  @IsIn(['SHOW', 'HIDE'])
  soldOutDisplay?: 'SHOW' | 'HIDE';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  lowPortionsThreshold?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  @Transform(({ value }) =>
    Array.isArray(value)
      ? [
          ...new Set(
            value.map((t) =>
              typeof t === 'string' ? t.trim().toLowerCase() : t,
            ),
          ),
        ].filter(Boolean)
      : value,
  )
  cuisineTags?: string[];

  @ValidateIf(nullable)
  @Transform(trimString)
  @Matches(/^\+?[0-9 ()-]{6,20}$/, {
    message: 'phone must be a valid phone number',
  })
  phone?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  addressLine1?: string;

  @ValidateIf(nullable)
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  addressLine2?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city?: string;

  @ValidateIf(nullable)
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  state?: string | null;

  @ValidateIf(nullable)
  @Transform(trimString)
  @IsString()
  @MaxLength(20)
  postalCode?: string | null;

  @IsOptional()
  @IsISO31661Alpha2()
  country?: string;

  @IsOptional()
  @IsTimeZone()
  timezone?: string;

  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @IsOptional()
  @IsPercent(30)
  taxRatePercent?: string;

  @IsOptional()
  @IsPercent(25)
  serviceChargePercent?: string;

  @IsOptional()
  @IsBoolean()
  tippingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  hasWaiterService?: boolean;

  /** Replaces the whole week: exactly one entry per day. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => OpeningHoursDayDto)
  openingHours?: OpeningHoursDayDto[];
}
