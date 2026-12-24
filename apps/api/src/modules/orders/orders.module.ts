import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { TablesModule } from '../tables/tables.module';
import { AdminOrdersController } from './admin-orders.controller';
import { KitchenController } from './kitchen.controller';
import { GuestOrdersService } from './guest-orders.service';
import { KitchenService } from './kitchen.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [RealtimeModule, TablesModule, InventoryModule],
  controllers: [OrdersController, AdminOrdersController, KitchenController],
  providers: [OrdersService, KitchenService, GuestOrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
