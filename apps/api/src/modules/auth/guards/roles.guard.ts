import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode, JwtPayload, UserRole } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { ROLES_KEY } from '../decorators/roles.decorator';

// Registered globally after JwtAuthGuard; a no-op on routes without @Roles.
// Compares request.user.role (string enum from the JWT) directly — roles are
// a plain enum on User, there is no Role table.
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const user = context.switchToHttp().getRequest().user as
      JwtPayload | undefined;
    if (!user || user.typ !== 'staff' || !requiredRoles.includes(user.role)) {
      throw AppException.forbidden(
        ErrorCode.AUTH_FORBIDDEN_ROLE,
        "Your role doesn't have access to this action.",
      );
    }
    return true;
  }
}
