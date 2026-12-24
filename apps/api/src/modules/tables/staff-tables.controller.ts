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
import { FloorTable, JwtPayload, UserRole } from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  HistoryQueryDto,
  OverrideTableDto,
  TransitionTableDto,
} from './dto/table-status.dto';
import { TableActor, TableStatusService } from './table-status.service';
import { TablesService } from './tables.service';

const staffActor = (user: JwtPayload): TableActor => ({
  type: 'STAFF',
  userId: user.sub,
  role: user.role,
});

// The live floor, shared by admin, waiter and kitchen screens. Which
// transitions each role may perform is decided by the shared state machine
// inside TableStatusService, not by per-route role lists.
@ApiTags('floor')
@ApiBearerAuth()
@Controller('staff/tables')
@Roles(UserRole.RESTAURANT_ADMIN, UserRole.WAITER, UserRole.KITCHEN)
export class StaffTablesController {
  constructor(
    private readonly tablesService: TablesService,
    private readonly tableStatus: TableStatusService,
  ) {}

  @Get()
  floor(@CurrentTenant() restaurantId: string): Promise<FloorTable[]> {
    return this.tablesService.getFloor(restaurantId);
  }

  @Post(':id/transitions')
  @HttpCode(HttpStatus.OK)
  async transition(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: TransitionTableDto,
  ): Promise<FloorTable> {
    await this.tableStatus.transitionAndEmit({
      restaurantId,
      tableId: id,
      to: dto.to,
      expectedFrom: dto.expectedStatus,
      actor: staffActor(user),
    });
    return this.tablesService.getFloorTable(restaurantId, id);
  }

  @Post(':id/override')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.RESTAURANT_ADMIN, UserRole.WAITER)
  async override(
    @CurrentUser() user: JwtPayload,
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: OverrideTableDto,
  ): Promise<FloorTable> {
    await this.tableStatus.transitionAndEmit({
      restaurantId,
      tableId: id,
      to: dto.to,
      expectedFrom: dto.expectedStatus,
      reason: dto.reason,
      override: true,
      actor: staffActor(user),
    });
    return this.tablesService.getFloorTable(restaurantId, id);
  }

  @Get(':id/history')
  history(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Query() query: HistoryQueryDto,
  ) {
    return this.tablesService.getHistory(restaurantId, id, query.limit);
  }

  @Get(':id/orders')
  orders(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.tablesService.getOpenOrders(restaurantId, id);
  }
}
