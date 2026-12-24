import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode, JwtPayload, UserRole } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { OwnerOnlyGuard } from './owner-only.guard';
import { RolesGuard } from './roles.guard';

const staff = (overrides: Partial<JwtPayload> = {}): JwtPayload => ({
  typ: 'staff',
  sub: 'user-1',
  role: UserRole.RESTAURANT_ADMIN,
  restaurantId: 'r-1',
  isOwner: false,
  sessionId: 's-1',
  ...overrides,
});

const contextFor = (user: unknown) =>
  ({
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as AppException).code;
  }
  return undefined;
};

describe('RolesGuard', () => {
  const guardRequiring = (roles?: UserRole[]) => {
    const reflector = {
      getAllAndOverride: () => roles,
    } as unknown as Reflector;
    return new RolesGuard(reflector);
  };

  it('allows any authenticated caller when no roles are declared', () => {
    expect(guardRequiring(undefined).canActivate(contextFor(staff()))).toBe(
      true,
    );
  });

  it('allows a listed role', () => {
    const guard = guardRequiring([UserRole.RESTAURANT_ADMIN]);
    expect(guard.canActivate(contextFor(staff()))).toBe(true);
  });

  it('rejects an unlisted role with AUTH_FORBIDDEN_ROLE', () => {
    const guard = guardRequiring([UserRole.RESTAURANT_ADMIN]);
    expect(
      codeOf(() =>
        guard.canActivate(contextFor(staff({ role: UserRole.WAITER }))),
      ),
    ).toBe(ErrorCode.AUTH_FORBIDDEN_ROLE);
  });

  it('rejects guest tokens on role-protected routes', () => {
    const guard = guardRequiring([UserRole.RESTAURANT_ADMIN]);
    const guest = { typ: 'guest', restaurantId: 'r-1', tableId: 't-1' };
    expect(codeOf(() => guard.canActivate(contextFor(guest)))).toBe(
      ErrorCode.AUTH_FORBIDDEN_ROLE,
    );
  });
});

describe('OwnerOnlyGuard', () => {
  const guard = new OwnerOnlyGuard();

  it('allows the owner', () => {
    expect(guard.canActivate(contextFor(staff({ isOwner: true })))).toBe(true);
  });

  it('rejects a manager (admin without isOwner)', () => {
    expect(codeOf(() => guard.canActivate(contextFor(staff())))).toBe(
      ErrorCode.AUTH_OWNER_ONLY,
    );
  });

  it('rejects isOwner on a non-admin role (defense in depth)', () => {
    const forged = staff({ role: UserRole.WAITER, isOwner: true });
    expect(codeOf(() => guard.canActivate(contextFor(forged)))).toBe(
      ErrorCode.AUTH_OWNER_ONLY,
    );
  });

  it('rejects a missing user', () => {
    expect(codeOf(() => guard.canActivate(contextFor(undefined)))).toBe(
      ErrorCode.AUTH_OWNER_ONLY,
    );
  });
});
