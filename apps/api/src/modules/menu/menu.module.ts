import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AdminMenuController, PublicMenuController } from './menu.controller';
import { MenuService } from './menu.service';

@Module({
  imports: [RealtimeModule, InventoryModule],
  controllers: [AdminMenuController, PublicMenuController],
  providers: [MenuService],
  exports: [MenuService],
})
export class MenuModule {}
