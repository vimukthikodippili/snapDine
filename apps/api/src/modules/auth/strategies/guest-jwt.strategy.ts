import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ErrorCode, GuestJwtPayload } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { AuthConfig } from '../../../config/config.type';

// Separate passport strategy from staff auth (name 'guest-jwt'), signed with
// GUEST_JWT_SECRET — a distinct secret and trust boundary from both the
// staff access token and the QR token itself.
@Injectable()
export class GuestJwtStrategy extends PassportStrategy(Strategy, 'guest-jwt') {
  constructor(configService: ConfigService) {
    const authConfig = configService.get<AuthConfig>('auth')!;
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: authConfig.guestJwtSecret,
    });
  }

  validate(payload: GuestJwtPayload): GuestJwtPayload {
    if (payload.typ !== 'guest') {
      throw AppException.unauthorized(
        ErrorCode.AUTH_TOKEN_INVALID,
        'Your table session is invalid. Please scan the QR code again.',
      );
    }
    return payload;
  }
}
