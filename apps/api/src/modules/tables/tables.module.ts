import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { InventoryModule } from '../inventory/inventory.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { CustomerTableController } from './customer-table.controller';
import { QrPrintService } from './qr-print.service';
import { QrService } from './qr.service';
import { StaffTablesController } from './staff-tables.controller';
import { AssignmentService } from './assignment.service';
import {
  CustomerTableCallsController,
  StaffTableCallsController,
} from './table-calls.controller';
import { TableCallsService } from './table-calls.service';
import { TableStatusService } from './table-status.service';
import { TablesController } from './tables.controller';
import { TablesService } from './tables.service';

// No dependency on AuthModule: guard/decorator classes used in the
// controllers are plain TS imports, not Nest module imports, which avoids a
// circular AuthModule <-> TablesModule dependency (AuthModule imports this
// module for QrService and TableStatusService).
@Module({
  imports: [JwtModule.register({}), RealtimeModule, InventoryModule],
  controllers: [
    TablesController,
    StaffTablesController,
    CustomerTableController,
    CustomerTableCallsController,
    StaffTableCallsController,
  ],
  providers: [
    TablesService,
    QrService,
    QrPrintService,
    TableStatusService,
    AssignmentService,
    TableCallsService,
  ],
  exports: [QrService, TablesService, TableStatusService, AssignmentService],
})
export class TablesModule {}
