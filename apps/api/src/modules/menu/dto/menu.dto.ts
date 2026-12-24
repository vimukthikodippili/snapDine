import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ALLERGENS, MENU_LIMITS, TaxClass } from '@snapdine/types';
import { IsMoney } from '../../../common/validation/is-money';
import { trimString } from '../../users/dto/create-staff-user.dto';

export class CreateCategoryDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MENU_LIMITS.categoryNameMax)
  name!: string;
}

export class UpdateCategoryDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MENU_LIMITS.categoryNameMax)
  name?: string;

  /** Hide a whole category from guests (e.g. "Breakfast" after 11am). */
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ReorderDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  ids!: string[];
}

const nullableString = (_: unknown, value: unknown) =>
  value !== null && value !== undefined;

export class CreateMenuItemDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MENU_LIMITS.nameMax)
  name!: string;

  @IsMoney({ max: MENU_LIMITS.priceMax })
  price!: string;

  @ValidateIf(nullableString)
  @Transform(trimString)
  @IsString()
  @MaxLength(MENU_LIMITS.descriptionMax)
  description?: string | null;

  @ValidateIf(nullableString)
  @IsString()
  categoryId?: string | null;

  /** Key from POST /admin/uploads (purpose "menu-item"); null removes. */
  @ValidateIf(nullableString)
  @IsString()
  @MaxLength(200)
  photoKey?: string | null;

  @IsOptional()
  @IsBoolean()
  isVegetarian?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(ALLERGENS, { each: true })
  allergens?: string[];

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  // --- Module 11: selling at the register ------------------------------------
  /** EAN/UPC digits or Code128 text, as the scanner sends it. */
  @ValidateIf(nullableString)
  @Transform(trimString)
  @IsString()
  @Matches(/^[A-Za-z0-9-]{3,32}$/, {
    message: 'barcode must be 3–32 letters, digits or -',
  })
  barcode?: string | null;

  @ValidateIf(nullableString)
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  sku?: string | null;

  @IsOptional()
  @IsEnum(TaxClass)
  taxClass?: TaxClass;

  /** Sold as-is over the counter: never sent to the kitchen. */
  @IsOptional()
  @IsBoolean()
  isRetailProduct?: boolean;

  /** Pinned to the register's quick keys. */
  @IsOptional()
  @IsBoolean()
  quickKey?: boolean;

  /** The cashier types the price at the till. */
  @IsOptional()
  @IsBoolean()
  openPrice?: boolean;
}

export class UpdateMenuItemDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MENU_LIMITS.nameMax)
  name?: string;

  @IsOptional()
  @IsMoney({ max: MENU_LIMITS.priceMax })
  price?: string;

  @ValidateIf(nullableString)
  @Transform(trimString)
  @IsString()
  @MaxLength(MENU_LIMITS.descriptionMax)
  description?: string | null;

  @ValidateIf(nullableString)
  @IsString()
  categoryId?: string | null;

  @ValidateIf(nullableString)
  @IsString()
  @MaxLength(200)
  photoKey?: string | null;

  @IsOptional()
  @IsBoolean()
  isVegetarian?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(ALLERGENS, { each: true })
  allergens?: string[];

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  // --- Module 11: selling at the register ------------------------------------
  /** EAN/UPC digits or Code128 text, as the scanner sends it. */
  @ValidateIf(nullableString)
  @Transform(trimString)
  @IsString()
  @Matches(/^[A-Za-z0-9-]{3,32}$/, {
    message: 'barcode must be 3–32 letters, digits or -',
  })
  barcode?: string | null;

  @ValidateIf(nullableString)
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  sku?: string | null;

  @IsOptional()
  @IsEnum(TaxClass)
  taxClass?: TaxClass;

  /** Sold as-is over the counter: never sent to the kitchen. */
  @IsOptional()
  @IsBoolean()
  isRetailProduct?: boolean;

  /** Pinned to the register's quick keys. */
  @IsOptional()
  @IsBoolean()
  quickKey?: boolean;

  /** The cashier types the price at the till. */
  @IsOptional()
  @IsBoolean()
  openPrice?: boolean;
}

export class AvailabilityDto {
  @IsBoolean()
  isAvailable!: boolean;
}
