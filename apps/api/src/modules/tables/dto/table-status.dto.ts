import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { OVERRIDE_REASON_MAX, TableStatus } from '@snapdine/types';
import { trimString } from '../../users/dto/create-staff-user.dto';

export class TransitionTableDto {
  @IsEnum(TableStatus)
  to!: TableStatus;

  // Required: the status the client's screen shows. If the table has moved
  // since, the request fails with TABLE_STATUS_CONFLICT instead of acting on
  // stale information.
  @IsEnum(TableStatus)
  expectedStatus!: TableStatus;
}

export class OverrideTableDto extends TransitionTableDto {
  // Length is enforced by TableStatusService (TABLE_OVERRIDE_REASON_REQUIRED)
  // so the rule and its error code live in one place; this only types it.
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(OVERRIDE_REASON_MAX)
  reason?: string;
}

export class HistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
