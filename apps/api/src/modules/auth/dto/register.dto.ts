import { OmitType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CreateRestaurantDto } from '../../restaurants/dto/create-restaurant.dto';
import {
  normalizeEmail,
  trimString,
} from '../../users/dto/create-staff-user.dto';

export class RegisterOwnerDto {
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, {
    message: 'password must contain at least one letter and one number',
  })
  password!: string;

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
}

// Self-serve signups never choose their own slug — it's derived from the
// name (see RestaurantsService), which avoids squatting on brand slugs.
export class RegisterRestaurantDto extends OmitType(CreateRestaurantDto, [
  'slug',
] as const) {}

export class RegisterDto {
  @ValidateNested()
  @Type(() => RegisterRestaurantDto)
  restaurant!: RegisterRestaurantDto;

  @ValidateNested()
  @Type(() => RegisterOwnerDto)
  owner!: RegisterOwnerDto;
}
