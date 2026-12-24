import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { AppException } from '../../../common/errors';
import {
  IS_GUEST_ROUTE_KEY,
  IS_PUBLIC_KEY,
} from '../decorators/public.decorator';
import { toAuthException } from './auth-error.util';

// Staff (SUPER_ADMIN/RESTAURANT_ADMIN/WAITER/KITCHEN) access tokens,
// validated by JwtStrategy. Registered globally as APP_GUARD — routes opt
// out only via @Public() or @GuestRoute().
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const skip =
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ||
      this.reflector.getAllAndOverride<boolean>(IS_GUEST_ROUTE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
    if (skip) {
      return true;
    }
    return super.canActivate(context);
  }

  // Passport reports *why* auth failed via `info`; surface that as a precise
  // error code so the frontend knows whether to refresh or re-login.
  handleRequest<TUser>(err: unknown, user: TUser, info: unknown): TUser {
    if (err instanceof AppException) throw err;
    if (err || !user) throw toAuthException(info);
    return user;
  }
}
