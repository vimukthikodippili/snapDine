import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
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
import {
  BusinessType,
  CashMovementType,
  COUNTER_LIMITS,
  DiscountType,
  OFFLINE_LIMITS,
  OFFLINE_REF_PATTERN,
  OrderType,
  PaymentMethod,
  POS_LIMITS,
  POS_REPORT_RANGES,
  PosReportRange,
} from '@snapdine/types';
import { IsAmount, IsMoney } from '../../../common/validation/is-money';
import { IsPercent } from '../../../common/validation/validators';
import { trimString } from '../../users/dto/create-staff-user.dto';

const L = POS_LIMITS;
const present = (_: unknown, value: unknown) =>
  value !== null && value !== undefined;
const PIN = /^\d{4,6}$/;
const CODE = /^[A-Za-z0-9-]{1,8}$/;

// A discount value: a percentage (0–100) or an amount, as a decimal string.
const DISCOUNT_VALUE = /^\d{1,7}(\.\d{1,2})?$/;

export class DiscountDto {
  @IsEnum(DiscountType)
  type!: DiscountType;

  @IsString()
  @Matches(DISCOUNT_VALUE, {
    message: 'value must be a number with at most 2 decimals',
  })
  value!: string;
}

export class PosLineDto {
  @ValidateIf(present)
  @IsString()
  @IsNotEmpty()
  menuItemId?: string | null;

  @IsInt()
  @Min(1)
  @Max(L.lineQtyMax)
  quantity!: number;

  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @MaxLength(L.noteMax)
  notes?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(L.modifiersMax)
  @IsString({ each: true })
  @MaxLength(L.modifierMax, { each: true })
  modifiers?: string[];

  @ValidateIf(present)
  @IsMoney({ max: L.amountMax })
  unitPrice?: string | null;

  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string | null;

  @ValidateIf(present)
  @ValidateNested()
  @Type(() => DiscountDto)
  discount?: DiscountDto | null;
}

export class UpsertPosOrderDto {
  @IsEnum(OrderType)
  orderType!: OrderType;

  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one item' })
  @ArrayMaxSize(L.linesMax)
  @ValidateNested({ each: true })
  @Type(() => PosLineDto)
  lines!: PosLineDto[];

  @ValidateIf(present)
  @IsString()
  tableId?: string | null;

  @ValidateIf(present)
  @ValidateNested()
  @Type(() => DiscountDto)
  discount?: DiscountDto | null;

  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @MaxLength(L.reasonMax)
  discountReason?: string | null;

  @ValidateIf(present)
  @IsString()
  @Matches(PIN, { message: 'PIN must be 4 to 6 digits' })
  managerPin?: string | null;
}

export class HoldPosOrderDto {
  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @MaxLength(L.heldLabelMax)
  label?: string | null;
}

export class ReasonDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason' })
  @MaxLength(L.reasonMax)
  reason!: string;
}

export class TenderDto {
  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @IsMoney({ max: L.amountMax })
  amount!: string;

  @ValidateIf(present)
  @IsMoney({ max: L.amountMax })
  tendered?: string | null;

  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  reference?: string | null;
}

export class PayPosOrderDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,80}$/, {
    message: 'idempotencyKey must be 8–80 letters, digits, - or _',
  })
  idempotencyKey!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => TenderDto)
  payments!: TenderDto[];

  @ValidateIf(present)
  @IsEmail()
  receiptEmail?: string | null;
}

export class RefundLineDto {
  @IsString()
  @IsNotEmpty()
  lineId!: string;

  @IsInt()
  @Min(1)
  @Max(L.lineQtyMax)
  quantity!: number;
}

export class RefundPosOrderDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.linesMax)
  @ValidateNested({ each: true })
  @Type(() => RefundLineDto)
  lines?: RefundLineDto[];

  @ValidateIf(present)
  @IsMoney({ max: L.amountMax })
  amount?: string;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason for the refund' })
  @MaxLength(L.reasonMax)
  reason!: string;

  @ValidateIf(present)
  @IsString()
  @Matches(PIN, { message: 'PIN must be 4 to 6 digits' })
  managerPin?: string;

  @IsBoolean()
  restock!: boolean;
}

export class PosOrdersQueryDto {
  @IsOptional()
  @IsIn(['open', 'held', 'pending', 'today', 'shift'])
  view?: 'open' | 'held' | 'pending' | 'today' | 'shift';

  /** Receipt number or token search. */
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  q?: string;
}

export class PosProductsQueryDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  q?: string;
}

// --- Shifts --------------------------------------------------------------------------

export class OpenShiftDto {
  @IsString()
  @IsNotEmpty()
  registerId!: string;

  @IsAmount({ max: L.amountMax })
  openingFloat!: string;
}

export class CashMovementDto {
  @IsEnum(CashMovementType)
  type!: CashMovementType;

  @IsMoney({ max: L.amountMax })
  amount!: string;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason' })
  @MaxLength(L.reasonMax)
  reason!: string;
}

export class CloseShiftDto {
  @IsAmount({ max: L.amountMax })
  countedCash!: string;

  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @MaxLength(L.reasonMax)
  note?: string | null;
}

// --- Admin -----------------------------------------------------------------------------

export class UpsertRegisterDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name!: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(CODE, { message: 'code must be 1–8 letters, digits or -' })
  code!: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateBusinessSettingsDto {
  @IsOptional()
  @IsEnum(BusinessType)
  businessType?: BusinessType;

  @IsOptional()
  @IsBoolean()
  tablesEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  kitchenEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  qrOrderingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  taxInclusive?: boolean;

  @IsOptional()
  @IsPercent(99)
  maxCashierDiscountPct?: string;

  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  receiptHeader?: string | null;

  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  receiptFooter?: string | null;

  @IsOptional()
  @IsBoolean()
  payAtCounterEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  sendToKitchenBeforePayment?: boolean;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(240)
  pendingOrderTtlMinutes?: number;
}

export class SetPinDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password!: string;

  @IsString()
  @Matches(PIN, { message: 'PIN must be 4 to 6 digits' })
  pin!: string;
}

export class PosReportQueryDto {
  @IsOptional()
  @IsIn(POS_REPORT_RANGES)
  range: PosReportRange = 'today';

  @IsOptional()
  @IsString()
  cashierId?: string;

  @IsOptional()
  @IsEnum(OrderType)
  orderType?: OrderType;
}

// --- Pay at the counter (public, from the customer's phone) ---------------------------

export class CounterOrderItemDto {
  @IsString()
  @IsNotEmpty()
  menuItemId!: string;

  @IsInt()
  @Min(1)
  @Max(COUNTER_LIMITS.maxQuantity)
  quantity!: number;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  notes?: string | null;
}

export class CreateCounterOrderDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Add something to your order first' })
  @ArrayMaxSize(COUNTER_LIMITS.maxLines)
  @ValidateNested({ each: true })
  @Type(() => CounterOrderItemDto)
  items!: CounterOrderItemDto[];

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,80}$/, {
    message: 'idempotencyKey must be 8–80 letters, digits, - or _',
  })
  idempotencyKey!: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  customerName?: string | null;
}

// --- Offline sync -------------------------------------------------------------------------

export class OfflineSaleDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,80}$/)
  clientId!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,80}$/, {
    message: 'idempotencyKey must be 8–80 letters, digits, - or _',
  })
  idempotencyKey!: string;

  @IsString()
  @Matches(OFFLINE_REF_PATTERN, { message: 'offlineRef looks wrong' })
  offlineRef!: string;

  @IsISO8601()
  soldAt!: string;

  /** A draft this sale replaced (saved before the network dropped); voided on sync. */
  @ValidateIf(present)
  @IsString()
  @MaxLength(40)
  draftId?: string | null;

  @IsEnum(OrderType)
  orderType!: OrderType;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.linesMax)
  @ValidateNested({ each: true })
  @Type(() => PosLineDto)
  lines!: PosLineDto[];

  @ValidateIf(present)
  @ValidateNested()
  @Type(() => DiscountDto)
  discount?: DiscountDto | null;

  @ValidateIf(present)
  @Transform(trimString)
  @IsString()
  @MaxLength(L.reasonMax)
  discountReason?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => TenderDto)
  payments!: TenderDto[];
}

export class SyncDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(OFFLINE_LIMITS.syncBatch)
  @ValidateNested({ each: true })
  @Type(() => OfflineSaleDto)
  sales!: OfflineSaleDto[];
}
