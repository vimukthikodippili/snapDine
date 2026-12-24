import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtPayload, UserRole } from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { OrdersService, StaffActor } from '../orders/orders.service';
import { BillingService } from '../payments/billing.service';
import { PaymentsService } from '../payments/payments.service';
import {
  EarningsQueryDto,
  ManualOrderDto,
  ManualPaymentDto,
  ManualTipDto,
} from './dto/waiter.dto';
import { ShiftService } from './shift.service';
import { WaiterService } from './waiter.service';

const staff = (user: JwtPayload): StaffActor => ({
  type: 'STAFF',
  userId: user.sub,
  role: user.role,
});

// The waiter's phone (Module 5). Admins can use every screen too — managers
// often work the floor. What each role may do to orders and tables is still
// decided by the shared state machines, not by these route roles.
@ApiTags('waiter')
@ApiBearerAuth()
@Controller('waiter')
@Roles(UserRole.WAITER, UserRole.RESTAURANT_ADMIN)
export class WaiterController {
  constructor(
    private readonly waiter: WaiterService,
    private readonly shifts: ShiftService,
    private readonly orders: OrdersService,
    private readonly billing: BillingService,
    private readonly payments: PaymentsService,
  ) {}

  // --- Shift & tables ----------------------------------------------------------------

  @Get('shift')
  shift(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
  ) {
    return this.shifts.state(restaurantId, user.sub);
  }

  @Post('shift/start')
  @HttpCode(HttpStatus.OK)
  startShift(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
  ) {
    return this.shifts.start(restaurantId, user.sub);
  }

  @Post('shift/end')
  @HttpCode(HttpStatus.OK)
  endShift(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
  ) {
    return this.shifts.end(restaurantId, user.sub);
  }

  @Get('my-tables')
  myTables(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
  ) {
    return this.waiter.myTables(restaurantId, user.sub);
  }

  // --- Orders ------------------------------------------------------------------------

  @Post('orders/manual')
  createManualOrder(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: ManualOrderDto,
  ) {
    return this.orders.createManual(staff(user), restaurantId, dto);
  }

  @Post('orders/:id/serve')
  @HttpCode(HttpStatus.OK)
  serve(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.waiter.serve(staff(user), restaurantId, id);
  }

  // --- Bill, payment, tips -----------------------------------------------------------

  @Get('tables/:id/bill')
  async bill(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return (await this.billing.billFor(restaurantId, id)).bill;
  }

  @Post('payments/manual')
  @HttpCode(HttpStatus.OK)
  pay(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: ManualPaymentDto,
  ) {
    return this.payments.settleManual(staff(user), restaurantId, dto);
  }

  @Post('tips/manual')
  logTip(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Body() dto: ManualTipDto,
  ) {
    return this.payments.logTip(staff(user), restaurantId, dto);
  }

  @Get('earnings')
  earnings(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Query() query: EarningsQueryDto,
  ) {
    return this.waiter.earnings(restaurantId, user.sub, query.range);
  }
}
