import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
  ValidateNested,
  ValidationOptions,
} from 'class-validator';
import {
  INVENTORY_LIMITS,
  INVENTORY_REPORT_RANGES,
  InventoryItemType,
  InventoryReportRange,
  InventoryUnit,
  MenuTrackingMode,
  WasteReason,
} from '@snapdine/types';
import { trimString } from '../../users/dto/create-staff-user.dto';

const QTY = /^\d{1,9}(\.\d{1,3})?$/;
const COST = /^\d{1,8}(\.\d{1,4})?$/;

/**
 * A quantity as a decimal *string* (≤ 3 decimals), never a JS number — stock
 * is Decimal(12,3) and must not drift through floats. `positive` rejects 0.
 */
export function IsQty({ positive = false } = {}, options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isQty',
      validator: {
        validate: (v: unknown) =>
          typeof v === 'string' && QTY.test(v) && (!positive || Number(v) > 0),
        defaultMessage: (args) =>
          `${args?.property} must be a ${positive ? 'positive ' : ''}number with at most 3 decimals`,
      },
    },
    options,
  );
}

export function IsCost(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isCost',
      validator: {
        validate: (v: unknown) =>
          typeof v === 'string' &&
          COST.test(v) &&
          Number(v) <= INVENTORY_LIMITS.costMax,
        defaultMessage: (args) =>
          `${args?.property} must be an amount with at most 4 decimals`,
      },
    },
    options,
  );
}

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class CreateInventoryItemDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(INVENTORY_LIMITS.nameMax)
  name!: string;

  @IsEnum(InventoryItemType)
  type!: InventoryItemType;

  @IsEnum(InventoryUnit)
  unit!: InventoryUnit;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(INVENTORY_LIMITS.categoryMax)
  category?: string | null;

  @IsQty()
  reorderLevel!: string;

  @IsQty()
  criticalLevel!: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsQty()
  reorderToQty?: string | null;

  @IsCost()
  costPerUnit!: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  supplierId?: string | null;

  @IsOptional()
  @IsQty()
  openingQty?: string;
}

export class UpdateInventoryItemDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(INVENTORY_LIMITS.nameMax)
  name?: string;

  @IsOptional()
  @IsEnum(InventoryItemType)
  type?: InventoryItemType;

  @IsOptional()
  @IsEnum(InventoryUnit)
  unit?: InventoryUnit;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(INVENTORY_LIMITS.categoryMax)
  category?: string | null;

  @IsOptional()
  @IsQty()
  reorderLevel?: string;

  @IsOptional()
  @IsQty()
  criticalLevel?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsQty()
  reorderToQty?: string | null;

  @IsOptional()
  @IsCost()
  costPerUnit?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  supplierId?: string | null;
}

export class ReceiveStockDto {
  @IsQty({ positive: true })
  qty!: string;

  @IsOptional()
  @IsCost()
  costPerUnit?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(INVENTORY_LIMITS.reasonMax)
  note?: string;
}

export class LogWasteDto {
  @IsQty({ positive: true })
  qty!: string;

  @IsEnum(WasteReason)
  reason!: WasteReason;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(INVENTORY_LIMITS.reasonMax)
  note?: string;

  @IsOptional()
  @IsString()
  orderId?: string;
}

export class AdjustStockDto {
  @IsQty()
  countedQty!: string;

  /** Required: a count change is always explained in the ledger. */
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({
    message: 'Give a reason for the adjustment (e.g. “Monthly stock count”).',
  })
  @MaxLength(INVENTORY_LIMITS.reasonMax)
  reason!: string;
}

export class SetPortionsDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(INVENTORY_LIMITS.portionsMax)
  portions!: number;
}

export class RecipeLineDto {
  @IsString()
  @IsNotEmpty()
  inventoryItemId!: string;

  @IsQty({ positive: true })
  qtyPerPortion!: string;
}

export class UpdateTrackingDto {
  @IsEnum(MenuTrackingMode)
  trackingMode!: MenuTrackingMode;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(INVENTORY_LIMITS.portionsMax)
  portionsRemaining?: number | null;

  @IsOptional()
  @ArrayMaxSize(INVENTORY_LIMITS.recipeLinesMax)
  @ValidateNested({ each: true })
  @Type(() => RecipeLineDto)
  lines?: RecipeLineDto[];
}

export class UpsertSupplierDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsEmail()
  @MaxLength(120)
  email?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

export class UpdateSupplierDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsEmail()
  @MaxLength(120)
  email?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

export class ReportQueryDto {
  @IsOptional()
  @IsIn(INVENTORY_REPORT_RANGES)
  range?: InventoryReportRange;
}
