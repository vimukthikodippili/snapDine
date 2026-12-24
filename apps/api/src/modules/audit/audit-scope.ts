import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import {
  AUDIT_CATEGORIES,
  AuditCategory,
  DEFAULT_MANAGER_CATEGORIES,
  ErrorCode,
  JwtPayload,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';

/** Who is reading the log and which categories they may see. */
export interface AuditScope {
  restaurantId: string;
  userId: string;
  isOwner: boolean;
  categories: AuditCategory[];
  /** Set when SnapDine support reads with a granted access token. */
  support?: { grantId: string };
}

const SCOPE_KEY = 'auditScope';

// The owner sees every category; a manager only the ones the owner allows
// (BILLING, SECURITY and SUPPORT are off by default); every other role is
// refused (they have /me/activity). The scope is applied in SQL by the
// query service — never filtered after the fact.
@Injectable()
export class AuditViewGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    // A support grant (Super Admin with a stated reason) resolves its own scope.
    if (req[SCOPE_KEY]) return true;
    const user = req.user as JwtPayload | undefined;
    if (
      !user ||
      user.typ !== 'staff' ||
      user.role !== UserRole.RESTAURANT_ADMIN ||
      !user.restaurantId
    ) {
      throw AppException.forbidden(
        ErrorCode.AUDIT_ACCESS_DENIED,
        'The activity log is for the owner and managers. Your own actions are under "My activity".',
      );
    }
    let categories = AUDIT_CATEGORIES;
    if (!user.isOwner) {
      const settings = await this.prisma.auditSettings.findUnique({
        where: { restaurantId: user.restaurantId },
        select: { managerCategories: true },
      });
      categories = (settings?.managerCategories as
        AuditCategory[] | undefined) ?? [...DEFAULT_MANAGER_CATEGORIES];
    }
    req[SCOPE_KEY] = {
      restaurantId: user.restaurantId,
      userId: user.sub,
      isOwner: user.isOwner,
      categories,
    } satisfies AuditScope;
    return true;
  }
}

export const CurrentAuditScope = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuditScope =>
    ctx.switchToHttp().getRequest()[SCOPE_KEY],
);

export const setAuditScope = (
  req: Record<string, unknown>,
  scope: AuditScope,
) => {
  req[SCOPE_KEY] = scope;
};
