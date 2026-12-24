import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import {
  EARNINGS_RANGES,
  EarningsRange,
  MANUAL_PAYMENT_METHODS,
  ManualPaymentMethod,
} from '@snapdine/types';
import { IsMoney } from '../../../common/validation/is-money';
import { CreateOrderDto } from '../../orders/dto/create-order.dto';

const MONEY_MAX = 10_000_000;

export class ManualOrderDto extends CreateOrderDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  tableId!: string;
}

export class ManualPaymentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  tableId!: string;

  @IsIn(MANUAL_PAYMENT_METHODS, {
    message:
      'method must be CASH or CARD (online payments arrive with checkout)',
  })
  method!: ManualPaymentMethod;

  @IsMoney({ max: MONEY_MAX })
  amount!: string;

  @IsOptional()
  @IsMoney({ max: MONEY_MAX })
  tenderedAmount?: string;

  @IsOptional()
  @IsMoney({ max: MONEY_MAX })
  tipAmount?: string;

  // One per attempt (a UUID from the client): a retry returns the first result.
  @IsString()
  @Length(8, 100)
  idempotencyKey!: string;
}

export class ManualTipDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  orderId!: string;

  @IsMoney({ max: MONEY_MAX })
  amount!: string;

  @IsIn(MANUAL_PAYMENT_METHODS)
  method!: ManualPaymentMethod;
}

export class EarningsQueryDto {
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? 'today' : value))
  @IsIn(EARNINGS_RANGES)
  range: EarningsRange = 'today';
}
