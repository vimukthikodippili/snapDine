import { Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { GuestJwtPayload, TableStatus } from '@snapdine/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { GuestRoute } from '../auth/decorators/public.decorator';
import { TableStatusService } from './table-status.service';
import { TablesService } from './tables.service';

@ApiTags('customer')
@ApiBearerAuth()
@Controller('customer/table')
@GuestRoute()
export class CustomerTableController {
  constructor(
    private readonly tablesService: TablesService,
    private readonly tableStatus: TableStatusService,
  ) {}

  // "Ask for the bill" from the guest's phone. Idempotent: asking twice
  // while already NEEDS_BILL is a no-op, not an error.
  @Post('request-bill')
  @HttpCode(HttpStatus.OK)
  async requestBill(
    @CurrentUser() guest: GuestJwtPayload,
  ): Promise<{ status: TableStatus }> {
    const table = await this.tablesService.findOneScoped(
      guest.restaurantId,
      guest.tableId,
    );
    this.tableStatus.assertGuestSeating(table, guest);

    const result = await this.tableStatus.transitionAndEmit({
      restaurantId: guest.restaurantId,
      tableId: guest.tableId,
      to: TableStatus.NEEDS_BILL,
      expectedFrom: table.status as TableStatus,
      actor: { type: 'GUEST' },
    });
    return { status: result.table.status as TableStatus };
  }
}
