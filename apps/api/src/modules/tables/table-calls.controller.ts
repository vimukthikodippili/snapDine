import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import {
  GuestJwtPayload,
  JwtPayload,
  TableCallReason,
  UserRole,
} from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { GuestRoute } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { TableCallsService } from './table-calls.service';

export class CreateTableCallDto {
  @IsEnum(TableCallReason)
  reason: TableCallReason = TableCallReason.WAITER;
}

@ApiTags('customer')
@ApiBearerAuth()
@Controller('customer/table-calls')
@GuestRoute()
export class CustomerTableCallsController {
  constructor(private readonly calls: TableCallsService) {}

  // Returns the table's open call if there already is one (200), else creates it.
  @Post()
  @HttpCode(HttpStatus.OK)
  create(
    @CurrentUser() guest: GuestJwtPayload,
    @Body() dto: CreateTableCallDto,
  ) {
    return this.calls.create(guest, dto.reason);
  }

  @Get('current')
  current(@CurrentUser() guest: GuestJwtPayload) {
    return this.calls.current(guest);
  }
}

@ApiTags('waiter')
@ApiBearerAuth()
@Controller('waiter/table-calls')
@Roles(UserRole.WAITER, UserRole.RESTAURANT_ADMIN)
export class StaffTableCallsController {
  constructor(private readonly calls: TableCallsService) {}

  @Post(':id/acknowledge')
  @HttpCode(HttpStatus.OK)
  acknowledge(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.calls.acknowledge(restaurantId, id, user.sub);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.calls.resolve(restaurantId, id, user.sub);
  }
}
