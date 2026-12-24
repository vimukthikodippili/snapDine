import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtPayload, UserRole } from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { OwnerOnlyGuard } from '../auth/guards/owner-only.guard';
import { TablesService } from '../tables/tables.service';
import {
  AcceptInviteDto,
  AssignTablesDto,
  InviteAdminDto,
  InviteStaffDto,
  UpdateAdminDto,
  UpdateStaffDto,
} from './dto/staff.dto';
import { StaffService } from './staff.service';

const MINUTE = 60_000;

// Waiters and kitchen staff — managers and the owner.
@ApiTags('staff')
@ApiBearerAuth()
@Controller('admin/staff')
@Roles(UserRole.RESTAURANT_ADMIN)
export class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly tables: TablesService,
  ) {}

  @Get()
  overview(@CurrentTenant() restaurantId: string) {
    return this.staff.overview(restaurantId);
  }

  @Post('invites')
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  invite(
    @CurrentUser() actor: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: InviteStaffDto,
  ) {
    return this.staff.invite(actor, restaurantId, dto);
  }

  @Post('invites/:id/resend')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  resend(
    @CurrentUser() actor: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.staff.resend(actor, restaurantId, id, false);
  }

  @Delete('invites/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.staff.revoke(restaurantId, id, false);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: UpdateStaffDto,
  ) {
    return this.staff.updateMember(actor, restaurantId, id, dto, false);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() actor: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.staff.removeMember(actor, restaurantId, id, false);
  }

  // Replaces the set of tables this person is assigned to.
  @Put(':id/tables')
  assignTables(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: AssignTablesDto,
  ) {
    return this.tables.assignTablesTo(restaurantId, id, dto.tableIds);
  }
}

// Managers (other RESTAURANT_ADMINs): the owner only. Managers run the
// restaurant day to day but can't add, demote or remove admins — so they
// can never lock the owner out.
@ApiTags('staff')
@ApiBearerAuth()
@Controller('admin/staff/admins')
@Roles(UserRole.RESTAURANT_ADMIN)
@UseGuards(OwnerOnlyGuard)
export class StaffAdminsController {
  constructor(private readonly staff: StaffService) {}

  @Post('invites')
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  invite(
    @CurrentUser() actor: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: InviteAdminDto,
  ) {
    return this.staff.invite(actor, restaurantId, {
      ...dto,
      role: UserRole.RESTAURANT_ADMIN,
    });
  }

  @Post('invites/:id/resend')
  @HttpCode(HttpStatus.OK)
  resend(
    @CurrentUser() actor: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.staff.resend(actor, restaurantId, id, true);
  }

  @Delete('invites/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.staff.revoke(restaurantId, id, true);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: UpdateAdminDto,
  ) {
    return this.staff.updateMember(actor, restaurantId, id, dto, true);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() actor: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.staff.removeMember(actor, restaurantId, id, true);
  }
}

// The invitee's side: no account yet, authorised by the emailed token.
@ApiTags('auth')
@Public()
@Controller('auth/invites/:token')
export class InvitesController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @Throttle({ default: { limit: 30, ttl: MINUTE } })
  preview(@Param('token') token: string) {
    return this.staff.preview(token);
  }

  @Post('accept')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: MINUTE } })
  accept(@Param('token') token: string, @Body() dto: AcceptInviteDto) {
    return this.staff.accept(token, dto);
  }
}
