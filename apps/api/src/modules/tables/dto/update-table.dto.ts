import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { trimString } from '../../users/dto/create-staff-user.dto';

// PATCH semantics: omitted = unchanged. `section` and `assignedWaiterId`
// accept null to clear. Status is intentionally not editable here — it only
// changes through the state machine (POST /staff/tables/:id/transitions).
export class UpdateTableDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  label?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  capacity?: number;

  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  section?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;

  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  assignedWaiterId?: string | null;
}
