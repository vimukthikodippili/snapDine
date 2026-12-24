import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { ErrorCode, GuestJwtPayload, JwtPayload } from '@snapdine/types';
import { AppException } from '../errors';

// Populated by JwtStrategy (staff) or GuestJwtStrategy (customer) — whichever
// guard ran for this route.
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): JwtPayload | GuestJwtPayload => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);

// The caller's restaurantId, taken from their verified token — never from a
// client-supplied param. This is the multi-tenant isolation boundary: every
// tenant-scoped service method receives its restaurantId from here. Throws
// for tokens without a tenant (SUPER_ADMIN) instead of letting `null` leak
// into a query as "no filter".
export const CurrentTenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const user = ctx.switchToHttp().getRequest().user as
      JwtPayload | GuestJwtPayload | undefined;
    if (!user?.restaurantId) {
      throw AppException.forbidden(
        ErrorCode.AUTH_TENANT_REQUIRED,
        'This action requires a restaurant-scoped account.',
      );
    }
    return user.restaurantId;
  },
);
