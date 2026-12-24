import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ErrorCode, JwtPayload } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { AuthConfig } from '../../../config/config.type';

// Staff access-token strategy (passport strategy name 'jwt', the default).
// Deliberately does not re-hit the database on every request — the payload
// carries role/restaurantId/isOwner. Logout revokes the refresh session, so
// a deactivated user loses access within one access-token lifetime (15m).
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(configService: ConfigService) {
    const authConfig = configService.get<AuthConfig>('auth')!;
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: authConfig.jwtSecret,
    });
  }

  validate(payload: JwtPayload): JwtPayload {
    if (payload.typ !== 'staff') {
      throw AppException.unauthorized(
        ErrorCode.AUTH_TOKEN_INVALID,
        'Your session is invalid. Please sign in again.',
      );
    }
    return payload;
  }
}
