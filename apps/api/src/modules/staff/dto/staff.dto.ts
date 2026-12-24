import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { UserRole } from '@snapdine/types';
import {
  normalizeEmail,
  trimString,
} from '../../users/dto/create-staff-user.dto';

// Roles a manager can hand out. RESTAURANT_ADMIN invites go through the
// owner-only /admin/staff/admins routes.
export const FLOOR_ROLES = [
  UserRole.WAITER,
  UserRole.KITCHEN,
  UserRole.CASHIER,
] as const;
export type FloorRole = (typeof FLOOR_ROLES)[number];

export class InviteStaffDto {
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsIn(FLOOR_ROLES)
  role!: FloorRole;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  firstName?: string;
}

export class InviteAdminDto {
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  firstName?: string;
}

export class UpdateStaffDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  firstName?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  lastName?: string;

  @IsOptional()
  @IsIn(FLOOR_ROLES)
  role?: FloorRole;

  /** false = deactivate (signs them out everywhere), true = reactivate. */
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

// Owner-only: demote a manager to a floor role, or (de)activate them.
export class UpdateAdminDto {
  @IsOptional()
  @IsIn(FLOOR_ROLES)
  role?: FloorRole;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class AssignTablesDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  tableIds!: string[];
}

export class AcceptInviteDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  firstName!: string;

  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  lastName!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, {
    message: 'password must contain at least one letter and one number',
  })
  password!: string;
}
