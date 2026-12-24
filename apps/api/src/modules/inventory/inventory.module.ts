import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { InventoryAlertsService } from './inventory-alerts.service';
import { InventoryAvailabilityService } from './inventory-availability.service';
import { InventoryCatalogService } from './inventory-catalog.service';
import {
  AdminInventoryController,
  InventoryReportsController,
  KitchenStockController,
  MenuTrackingController,
} from './inventory.controller';
import { InventoryFeatureGuard } from './inventory-feature.guard';
import { InventoryMenuSyncService } from './inventory-menu-sync.service';
import { InventoryReportsService } from './inventory-reports.service';
import { InventoryScheduler } from './inventory.scheduler';
import { InventoryService } from './inventory.service';
import { SuppliersService } from './suppliers.service';

// Module 10. Orders/kitchen/tables/menu import this module and call
// InventoryService from inside their own transactions; it imports none of
// them back, so there is no module cycle.
@Module({
  imports: [RealtimeModule, MailModule, NotificationsModule],
  controllers: [
    AdminInventoryController,
    InventoryReportsController,
    MenuTrackingController,
    KitchenStockController,
  ],
  providers: [
    InventoryService,
    InventoryCatalogService,
    InventoryAlertsService,
    InventoryAvailabilityService,
    InventoryMenuSyncService,
    InventoryReportsService,
    InventoryFeatureGuard,
    InventoryScheduler,
    SuppliersService,
  ],
  exports: [
    InventoryService,
    InventoryAvailabilityService,
    InventoryMenuSyncService,
    InventoryFeatureGuard,
  ],
})
export class InventoryModule {}
