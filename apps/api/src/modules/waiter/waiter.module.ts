import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsModule } from '../payments/payments.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { TablesModule } from '../tables/tables.module';
import { ShiftService } from './shift.service';
import { WaiterController } from './waiter.controller';
import { WaiterService } from './waiter.service';

// Module 5 — the waiter's phone: shifts, my tables, manual orders, serving,
// taking payment and tips. Orders and money go through the shared
// OrdersService / PaymentsService pipelines.
@Module({
  imports: [RealtimeModule, TablesModule, OrdersModule, PaymentsModule],
  controllers: [WaiterController],
  providers: [WaiterService, ShiftService],
})
export class WaiterModule {}
