import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { GuestAuthGuard } from '../guards/guest-auth.guard';

export const IS_PUBLIC_KEY = 'isPublic';
export const IS_GUEST_ROUTE_KEY = 'isGuestRoute';

// Staff authentication is ON by default (JwtAuthGuard is registered
// globally), so forgetting a decorator fails closed. These two are the only
// opt-outs:

// No authentication at all (login, register, QR scan, public menu, health).
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

// Customer routes authenticated by a guest-session token instead of a staff
// token. The two token types are never accepted interchangeably.
export const GuestRoute = () =>
  applyDecorators(
    SetMetadata(IS_GUEST_ROUTE_KEY, true),
    UseGuards(GuestAuthGuard),
  );
