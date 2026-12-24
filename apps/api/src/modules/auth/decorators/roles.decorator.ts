import { SetMetadata } from '@nestjs/common';
import { UserRole } from '@snapdine/types';

export const ROLES_KEY = 'roles';

// Flat exact-match membership check (see RolesGuard) — no implicit role
// hierarchy. Managers are RESTAURANT_ADMIN with isOwner=false, so
// owner-only actions additionally use OwnerOnlyGuard.
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
