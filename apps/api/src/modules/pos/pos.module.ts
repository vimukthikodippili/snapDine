import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { BillingAccessModule } from '../billing/access/billing-access.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PaymentsModule } from '../payments/payments.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { ManagerPinService } from './manager-pin.service';
import { PosAdminService } from './pos-admin.service';
import {
  MyPinController,
  PosCounterController,
  PosAdminController,
  PosBoardController,
  PosReportsController,
  PosController,
} from './pos.controller';
import { PosOrdersService } from './pos-orders.service';
import { PosProductsService } from './pos-products.service';
import { PosShiftsService } from './pos-shifts.service';
import { PosReportsService } from './pos-reports.service';
import { PosBoardService } from './pos-board.service';
import { PosCounterService } from './pos-counter.service';
import { PosOfflineService } from './pos-offline.service';

// Module 11: the cashier register (counter, takeaway and retail sales). It
// reuses the order pipeline (Order/OrderItem/Payment, the KDS, inventory,
// receipts) rather than a parallel one — only the way a sale starts differs.
@Module({
  imports: [
    JwtModule.register({}),
    BillingAccessModule,
    RealtimeModule,
    InventoryModule,
    PaymentsModule,
  ],
  controllers: [
    PosController,
    PosAdminController,
    PosBoardController,
    PosCounterController,
    PosReportsController,
    MyPinController,
  ],
  providers: [
    PosProductsService,
    PosOrdersService,
    PosShiftsService,
    PosReportsService,
    PosBoardService,
    PosCounterService,
    PosOfflineService,
    PosAdminService,
    ManagerPinService,
  ],
  exports: [PosShiftsService],
})
export class PosModule {}
