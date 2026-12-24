import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { normalizeEmail } from '../../users/dto/create-staff-user.dto';

export class StaffLoginDto {
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  // No MinLength here: password *policy* belongs to account creation. A
  // login form only needs a non-empty value; a short guess is simply wrong.
  @IsString()
  @IsNotEmpty()
  @MaxLength(72)
  password!: string;
}
