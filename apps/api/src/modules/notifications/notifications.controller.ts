import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { JwtPayload, UserRole } from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { NotificationsService } from './notifications.service';

export class NotificationPreferencesDto {
  @IsOptional()
  @IsBoolean()
  emailStockAlerts?: boolean;

  @IsOptional()
  @IsBoolean()
  dailyDigest?: boolean;
}

// The bell: every restaurant staff member sees only their own notifications.
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
@Roles(
  UserRole.RESTAURANT_ADMIN,
  UserRole.WAITER,
  UserRole.KITCHEN,
  UserRole.CASHIER,
)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Query('unread', new ParseBoolPipe({ optional: true })) unread?: boolean,
  ) {
    return this.notifications.list(user.sub, restaurantId, unread);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  readAll(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
  ) {
    return this.notifications.markAllRead(user.sub, restaurantId);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  read(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.notifications.markRead(user.sub, restaurantId, id);
  }

  @Get('preferences')
  preferences(@CurrentUser() user: JwtPayload) {
    return this.notifications.preferences(user.sub);
  }

  @Patch('preferences')
  updatePreferences(
    @CurrentUser() user: JwtPayload,
    @Body() dto: NotificationPreferencesDto,
  ) {
    return this.notifications.updatePreferences(user.sub, dto);
  }
}
