import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  COOK_MINUTES_MAX,
  COOK_MINUTES_MIN,
  OrderStatus,
  RejectionReason,
} from '@snapdine/types';
import { trimString } from '../../users/dto/create-staff-user.dto';

export class AcceptOrderDto {
  /** Estimated minutes until ready — starts the guest countdown. */
  @IsInt()
  @Min(COOK_MINUTES_MIN)
  @Max(COOK_MINUTES_MAX)
  cookMinutes!: number;
}

export class CookTimeDto {
  @IsInt()
  @Min(COOK_MINUTES_MIN)
  @Max(COOK_MINUTES_MAX)
  minutes!: number;
}

export class RejectOrderDto {
  @IsEnum(RejectionReason)
  reason!: RejectionReason;

  /** Internal note for staff; never shown to the guest. */
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  note?: string;

  /** Items (menuItemIds on this order) to mark sold out in the same step. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  soldOutItemIds?: string[];
}

export class OrderStatusDto {
  @IsIn([OrderStatus.PREPARING, OrderStatus.READY])
  status!: OrderStatus.PREPARING | OrderStatus.READY;

  /** What the screen showed; a mismatch means another tablet acted first. */
  @IsEnum(OrderStatus)
  expectedStatus!: OrderStatus;
}
