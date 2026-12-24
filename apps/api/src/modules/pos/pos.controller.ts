import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  Patch,
  PipeTransform,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ErrorCode, JwtPayload, UserRole } from '@snapdine/types';
import { AppException } from '../../common/errors';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AllowWhenSuspended } from '../billing/access/allow-when-suspended.decorator';
import {
  CashMovementDto,
  CreateCounterOrderDto,
  CloseShiftDto,
  HoldPosOrderDto,
  OpenShiftDto,
  PayPosOrderDto,
  PosOrdersQueryDto,
  PosProductsQueryDto,
  PosReportQueryDto,
  SyncDto,
  ReasonDto,
  RefundPosOrderDto,
  SetPinDto,
  UpdateBusinessSettingsDto,
  UpsertPosOrderDto,
  UpsertRegisterDto,
} from './dto/pos.dto';
import { ManagerPinService } from './manager-pin.service';
import { PosAdminService } from './pos-admin.service';
import { PosOrdersService } from './pos-orders.service';
import { PosProductsService } from './pos-products.service';
import { PosBoardService } from './pos-board.service';
import { PosCounterService } from './pos-counter.service';
import { PosOfflineService } from './pos-offline.service';
import { PosReportsService } from './pos-reports.service';
import { PosShiftsService } from './pos-shifts.service';
import { PosActor } from './pos-support';

const actorOf = (user: JwtPayload): PosActor => ({
  userId: user.sub,
  role: user.role,
});

/**
 * The register: cashiers and admins. Selling needs your own open shift
 * (checked in the services, 403 SHIFT_REQUIRED). Suspended restaurants can't
 * sell (global SubscriptionGuard) but can still close a shift and count cash.
 */
@ApiTags('pos')
@ApiBearerAuth()
@Controller('pos')
@Roles(UserRole.CASHIER, UserRole.RESTAURANT_ADMIN)
export class PosController {
  constructor(
    private readonly products: PosProductsService,
    private readonly orders: PosOrdersService,
    private readonly shifts: PosShiftsService,
    private readonly offline: PosOfflineService,
  ) {}

  @Get('config')
  config(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.products.config(restaurantId, actorOf(user));
  }

  @Get('products')
  catalog(
    @CurrentTenant() restaurantId: string,
    @Query() query: PosProductsQueryDto,
  ) {
    return this.products.catalog(restaurantId, query.q);
  }

  @Get('products/by-barcode/:code')
  byBarcode(
    @CurrentTenant() restaurantId: string,
    @Param('code') code: string,
  ) {
    return this.products.byBarcode(restaurantId, code);
  }

  // --- Shifts ------------------------------------------------------------------------

  @Get('shifts/current')
  @AllowWhenSuspended()
  current(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.shifts.current(restaurantId, user.sub);
  }

  @Get('shifts')
  @AllowWhenSuspended()
  listShifts(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.shifts.list(restaurantId, actorOf(user));
  }

  /** Module 11 (B3): provisional numbers this register can print while offline. */
  @Post('registers/:id/receipt-block')
  reserveBlock(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') registerId: string,
  ) {
    return this.offline.reserveBlock(restaurantId, actorOf(user), registerId);
  }

  /** Module 11 (B3): sales made offline, replayed once the network is back. */
  @Post('sync')
  @HttpCode(HttpStatus.OK)
  sync(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: SyncDto,
  ) {
    return this.offline.sync(restaurantId, actorOf(user), dto);
  }

  @Post('shifts/open')
  open(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: OpenShiftDto,
  ) {
    return this.shifts.open(restaurantId, actorOf(user), dto);
  }

  @Post('cash-movements')
  @AllowWhenSuspended()
  cashMovement(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CashMovementDto,
  ) {
    return this.shifts.cashMovement(restaurantId, actorOf(user), dto);
  }

  @Post('shifts/:id/close')
  @HttpCode(HttpStatus.OK)
  @AllowWhenSuspended()
  close(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CloseShiftDto,
  ) {
    return this.shifts.close(restaurantId, actorOf(user), id, dto);
  }

  @Get('shifts/:id/report')
  @AllowWhenSuspended()
  report(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.shifts.report(restaurantId, actorOf(user), id);
  }

  // --- Sales -------------------------------------------------------------------------

  @Get('orders')
  list(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Query() query: PosOrdersQueryDto,
  ) {
    return this.orders.list(restaurantId, actorOf(user), query);
  }

  @Post('orders')
  create(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpsertPosOrderDto,
  ) {
    return this.orders.upsert(restaurantId, actorOf(user), dto);
  }

  @Get('orders/:id')
  get(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.orders.get(restaurantId, id);
  }

  @Put('orders/:id')
  replace(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpsertPosOrderDto,
  ) {
    return this.orders.upsert(restaurantId, actorOf(user), dto, id);
  }

  @Post('orders/:id/hold')
  @HttpCode(HttpStatus.OK)
  hold(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: HoldPosOrderDto,
  ) {
    return this.orders.hold(restaurantId, actorOf(user), id, dto.label);
  }

  @Post('orders/:id/recall')
  @HttpCode(HttpStatus.OK)
  recall(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.orders.recall(restaurantId, actorOf(user), id);
  }

  @Post('orders/:id/void')
  @HttpCode(HttpStatus.OK)
  void(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.orders.void(restaurantId, actorOf(user), id, dto.reason);
  }

  @Post('orders/:id/pay')
  @HttpCode(HttpStatus.OK)
  pay(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: PayPosOrderDto,
  ) {
    return this.orders.pay(restaurantId, actorOf(user), id, dto);
  }

  @Post('orders/:id/collect')
  @HttpCode(HttpStatus.OK)
  collect(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.orders.collect(restaurantId, actorOf(user), id);
  }

  @Post('orders/:id/refund')
  @HttpCode(HttpStatus.OK)
  refund(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: RefundPosOrderDto,
  ) {
    return this.orders.refund(restaurantId, actorOf(user), id, dto);
  }

  @Get('orders/:id/receipt')
  receipt(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Query('copy', new ParseBoolPipe({ optional: true })) copy?: boolean,
  ) {
    return this.orders.receipt(restaurantId, id, !!copy);
  }
}

/** Owner + managers: business type, registers, the token board, PIN locks. */
/** Display links are opaque url-safe tokens; anything else is a 404, not a DB query. */
class ParseDisplayTokenPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(value)) {
      throw AppException.notFound(
        ErrorCode.NOT_FOUND,
        'This screen link is no longer valid. Open the current link from Business & POS settings.',
      );
    }
    return value;
  }
}

@ApiTags('public')
@Public()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@Controller('public/board')
export class PosBoardController {
  constructor(private readonly board: PosBoardService) {}

  /** Snapshot for a pickup screen; live changes arrive on the display socket. */
  @Get(':displayToken')
  snapshot(@Param('displayToken', new ParseDisplayTokenPipe()) token: string) {
    return this.board.snapshot(token);
  }
}

@ApiTags('public')
@Public()
@Controller('public/counter')
export class PosCounterController {
  constructor(private readonly counter: PosCounterService) {}

  /** Which shop this counter QR belongs to, and whether it's taking phone orders. */
  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  info(@Param('token') token: string) {
    return this.counter.info(token);
  }

  /** Places an order to pay at the counter. Retrying with the same key is safe. */
  @Post(':token/orders')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(@Param('token') token: string, @Body() dto: CreateCounterOrderDto) {
    return this.counter.create(token, dto);
  }

  /** The customer's phone polls this for its order's progress. */
  @Get('orders/:statusToken')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  status(@Param('statusToken') statusToken: string) {
    return this.counter.status(statusToken);
  }
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller('admin/reports/pos')
@Roles(UserRole.RESTAURANT_ADMIN)
export class PosReportsController {
  constructor(private readonly reports: PosReportsService) {}

  /** Counter sales: by hour, product, cashier and method; discounts, voids, refunds, shifts. */
  @Get()
  report(@CurrentTenant() restaurantId: string, @Query() q: PosReportQueryDto) {
    return this.reports.report(restaurantId, q);
  }
}

@ApiTags('pos (admin)')
@ApiBearerAuth()
@Controller('admin/pos')
@Roles(UserRole.RESTAURANT_ADMIN)
export class PosAdminController {
  constructor(
    private readonly admin: PosAdminService,
    private readonly pins: ManagerPinService,
    private readonly counter: PosCounterService,
  ) {}

  @Get('business')
  business(@CurrentTenant() restaurantId: string) {
    return this.admin.business(restaurantId);
  }

  @Patch('business')
  updateBusiness(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateBusinessSettingsDto,
  ) {
    return this.admin.updateBusiness(restaurantId, user.sub, dto);
  }

  /** The printable QR customers scan to order and pay at the counter. */
  @Get('business/counter-qr')
  counterQr(@CurrentTenant() restaurantId: string) {
    return this.counter.qr(restaurantId);
  }

  @Post('business/board')
  @HttpCode(HttpStatus.OK)
  rotateBoard(@CurrentTenant() restaurantId: string) {
    return this.admin.rotateBoard(restaurantId);
  }

  @Get('registers')
  registers(@CurrentTenant() restaurantId: string) {
    return this.admin.registers(restaurantId);
  }

  @Post('registers')
  createRegister(
    @CurrentTenant() restaurantId: string,
    @Body() dto: UpsertRegisterDto,
  ) {
    return this.admin.createRegister(restaurantId, dto);
  }

  @Put('registers/:id')
  updateRegister(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: UpsertRegisterDto,
  ) {
    return this.admin.updateRegister(restaurantId, id, dto);
  }

  @Post('staff/:userId/unlock-pin')
  @HttpCode(HttpStatus.NO_CONTENT)
  async unlock(
    @CurrentTenant() restaurantId: string,
    @Param('userId') userId: string,
  ) {
    await this.pins.unlock(restaurantId, userId);
  }
}

/** Your own approval PIN (owners and managers). */
@ApiTags('pos (admin)')
@ApiBearerAuth()
@Controller('me/pin')
@Roles(UserRole.RESTAURANT_ADMIN)
export class MyPinController {
  constructor(private readonly pins: ManagerPinService) {}

  @Get()
  status(@CurrentUser() user: JwtPayload) {
    return this.pins.status(user.sub);
  }

  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  async set(@CurrentUser() user: JwtPayload, @Body() dto: SetPinDto) {
    await this.pins.setPin(user.sub, dto.password, dto.pin);
  }
}
