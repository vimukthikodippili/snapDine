import { registerAs } from '@nestjs/config';
import { AuthConfig } from './config.type';

// Four distinct secrets by design: staff access/refresh tokens, the guest
// session token, and the QR token are different artifacts with different
// lifetimes and trust boundaries (the QR token is physically exposed on a
// printed/displayed code). Keeping them separate limits blast radius if one
// leaks and prevents accidentally accepting one token type as another.
export default registerAs('auth', (): AuthConfig => ({
  jwtSecret: process.env.JWT_SECRET as string,
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET as string,
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '30d',
  guestJwtSecret: process.env.GUEST_JWT_SECRET as string,
  guestJwtExpiresIn: process.env.GUEST_JWT_EXPIRES_IN ?? '4h',
  qrJwtSecret: process.env.QR_JWT_SECRET as string,
  qrJwtExpiresIn: process.env.QR_JWT_EXPIRES_IN || undefined,
}));
