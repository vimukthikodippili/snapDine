import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AUDIT_CATEGORIES,
  AUDIT_LIMITS,
  AuditCategory,
  AuditEntryDetail,
  AuditPage,
  AuditSettingsView,
  JwtPayload,
  UserRole,
} from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { OwnerOnlyGuard } from '../auth/guards/owner-only.guard';
import { AuditQueryService } from './audit-query.service';
import { AuditScope, AuditViewGuard, CurrentAuditScope } from './audit-scope';
import { AuditSettingsService } from './audit-settings.service';
import { AuditRead } from './audit.decorators';
import { AuditQueryDto, UpdateAuditSettingsDto } from './dto/audit.dto';

// The activity log is read-only by construction: this controller has GET
// routes only (POST verify/export live in AuditIntegrityController and are
// reads too). There is no PUT, PATCH or DELETE for entries anywhere — a test
// walks the router to keep it that way.
@ApiTags('Audit log')
@ApiBearerAuth()
@Controller('admin/audit-log')
@Roles(UserRole.RESTAURANT_ADMIN)
@UseGuards(AuditViewGuard)
export class AuditController {
  constructor(private readonly query: AuditQueryService) {}

  @Get()
  @AuditRead({
    category: AuditCategory.SECURITY,
    action: 'security.audit_viewed',
  })
  list(
    @CurrentAuditScope() scope: AuditScope,
    @Query() q: AuditQueryDto,
  ): Promise<AuditPage> {
    return this.query.list(scope, q);
  }

  @Get('people')
  people(@CurrentAuditScope() scope: AuditScope) {
    return this.query.people(scope.restaurantId);
  }

  @Get('entity/:type/:id')
  @AuditRead({
    category: AuditCategory.SECURITY,
    action: 'security.audit_viewed',
  })
  entity(
    @CurrentAuditScope() scope: AuditScope,
    @Param('type') type: string,
    @Param('id') id: string,
    @Query() q: AuditQueryDto,
  ): Promise<AuditPage> {
    return this.query.entityHistory(scope, type, id, q);
  }

  @Get('actors/:userId')
  @AuditRead({
    category: AuditCategory.SECURITY,
    action: 'security.audit_viewed',
  })
  actor(
    @CurrentAuditScope() scope: AuditScope,
    @Param('userId') userId: string,
    @Query() q: AuditQueryDto,
  ): Promise<AuditPage> {
    return this.query.actorActivity(scope, userId, q);
  }

  @Get(':id')
  detail(
    @CurrentAuditScope() scope: AuditScope,
    @Param('id') id: string,
  ): Promise<AuditEntryDetail> {
    return this.query.detail(scope, id);
  }
}

/** Every staff member's own recent actions (no access to anyone else's). */
@ApiTags('Audit log')
@ApiBearerAuth()
@Controller('me/activity')
@Roles(
  UserRole.RESTAURANT_ADMIN,
  UserRole.WAITER,
  UserRole.KITCHEN,
  UserRole.CASHIER,
)
export class MyActivityController {
  constructor(private readonly query: AuditQueryService) {}

  @Get()
  mine(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Query() q: AuditQueryDto,
  ): Promise<AuditPage> {
    const days = AUDIT_LIMITS.myActivityDays;
    const floor = new Date(Date.now() - days * 86_400_000).toISOString();
    return this.query.list(
      {
        restaurantId,
        userId: user.sub,
        isOwner: user.isOwner,
        categories: AUDIT_CATEGORIES,
      },
      // Own entries only, last 30 days, whatever the query asks for.
      {
        ...q,
        actorId: user.sub,
        from: q.from && q.from > floor ? q.from : floor,
        entityType: undefined,
        entityId: undefined,
      },
      { defaultDays: days },
    );
  }
}

@ApiTags('Audit log')
@ApiBearerAuth()
@Controller('admin/settings/audit')
@Roles(UserRole.RESTAURANT_ADMIN)
@UseGuards(OwnerOnlyGuard)
export class AuditSettingsController {
  constructor(private readonly settings: AuditSettingsService) {}

  @Get()
  get(@CurrentTenant() restaurantId: string): Promise<AuditSettingsView> {
    return this.settings.view(restaurantId);
  }

  @Patch()
  update(
    @CurrentTenant() restaurantId: string,
    @Body() dto: UpdateAuditSettingsDto,
  ): Promise<AuditSettingsView> {
    return this.settings.update(restaurantId, dto);
  }
}
