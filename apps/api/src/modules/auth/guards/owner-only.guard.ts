import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ErrorCode, JwtPayload, UserRole } from '@snapdine/types';
import { AppException } from '../../../common/errors';

// Composed alongside RolesGuard, not a replacement for it: RolesGuard checks
// role membership, this guard additionally requires the restaurant owner
// (RESTAURANT_ADMIN with isOwner=true). Applied to billing routes (Module 9)
// and removing admins, so managers can run day-to-day operations but can't
// touch the subscription or lock out the owner.
@Injectable()
export class OwnerOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest().user as
      JwtPayload | undefined;

    if (
      !user ||
      user.typ !== 'staff' ||
      user.role !== UserRole.RESTAURANT_ADMIN ||
      !user.isOwner
    ) {
      throw AppException.forbidden(
        ErrorCode.AUTH_OWNER_ONLY,
        'Only the restaurant owner can perform this action.',
      );
    }

    return true;
  }
}
