import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { GuestJwtPayload } from '@snapdine/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { GuestRoute } from '../auth/decorators/public.decorator';
import { CreateOrderDto } from './dto/create-order.dto';
import { GuestOrdersService } from './guest-orders.service';
import { OrdersService } from './orders.service';

@ApiTags('customer')
@ApiBearerAuth()
@Controller('customer/orders')
@GuestRoute()
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly guestOrders: GuestOrdersService,
  ) {}

  @Post()
  create(@CurrentUser() guest: GuestJwtPayload, @Body() dto: CreateOrderDto) {
    return this.ordersService.createFromGuestSession(guest, dto);
  }

  // The live status screen: this party's orders + serverTime for countdowns.
  @Get()
  list(@CurrentUser() guest: GuestJwtPayload) {
    return this.guestOrders.list(guest);
  }

  @Get(':id')
  one(@CurrentUser() guest: GuestJwtPayload, @Param('id') id: string) {
    return this.guestOrders.one(guest, id);
  }
}
