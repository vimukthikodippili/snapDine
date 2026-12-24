import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtPayload, UserRole } from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { TableActor } from '../tables/table-status.service';
import {
  AcceptOrderDto,
  CookTimeDto,
  OrderStatusDto,
  RejectOrderDto,
} from './dto/kitchen.dto';
import { KitchenService } from './kitchen.service';

const staff = (user: JwtPayload): TableActor => ({
  type: 'STAFF',
  userId: user.sub,
  role: user.role,
});

// The Kitchen Display System API. Which role may do what is decided by the
// shared order state machine (ORDER_TRANSITIONS), not per-route lists.
@ApiTags('kitchen')
@ApiBearerAuth()
@Controller('kitchen/orders')
@Roles(UserRole.KITCHEN, UserRole.RESTAURANT_ADMIN)
export class KitchenController {
  constructor(private readonly kitchen: KitchenService) {}

  @Get()
  queue(@CurrentTenant() restaurantId: string) {
    return this.kitchen.queue(restaurantId);
  }

  @Get(':id')
  ticket(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.kitchen.ticket(restaurantId, id);
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  accept(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: AcceptOrderDto,
  ) {
    return this.kitchen.accept(staff(user), restaurantId, id, dto.cookMinutes);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: RejectOrderDto,
  ) {
    return this.kitchen.reject(staff(user), restaurantId, id, dto);
  }

  @Patch(':id/cook-time')
  cookTime(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: CookTimeDto,
  ) {
    return this.kitchen.setCookTime(restaurantId, id, dto.minutes);
  }

  @Patch(':id/status')
  status(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: OrderStatusDto,
  ) {
    return this.kitchen.setStatus(
      staff(user),
      restaurantId,
      id,
      dto.status,
      dto.expectedStatus,
    );
  }
}
