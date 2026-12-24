import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtPayload, UserRole } from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  AdjustStockDto,
  CreateInventoryItemDto,
  LogWasteDto,
  ReceiveStockDto,
  ReportQueryDto,
  SetPortionsDto,
  UpdateInventoryItemDto,
  UpdateSupplierDto,
  UpdateTrackingDto,
  UpsertSupplierDto,
} from './dto/inventory.dto';
import { InventoryCatalogService } from './inventory-catalog.service';
import { InventoryFeatureGuard } from './inventory-feature.guard';
import { InventoryReportsService } from './inventory-reports.service';
import { InventoryService } from './inventory.service';
import { renderShoppingListPdf } from './shopping-list';
import { SuppliersService } from './suppliers.service';

/**
 * Owner + managers: everything — items, costs, thresholds, suppliers,
 * shopping list, reports. (The kitchen gets /kitchen/stock below; a kitchen
 * token here is refused by @Roles with 403.)
 */
@ApiTags('inventory (admin)')
@ApiBearerAuth()
@Controller('admin/inventory')
@Roles(UserRole.RESTAURANT_ADMIN)
@UseGuards(InventoryFeatureGuard)
export class AdminInventoryController {
  constructor(
    private readonly catalog: InventoryCatalogService,
    private readonly ledger: InventoryService,
    private readonly suppliers: SuppliersService,
  ) {}

  @Get()
  overview(
    @CurrentTenant() restaurantId: string,
    @Query('includeArchived', new ParseBoolPipe({ optional: true }))
    includeArchived?: boolean,
  ) {
    return this.catalog.overview(restaurantId, includeArchived);
  }

  @Post('items')
  create(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateInventoryItemDto,
  ) {
    return this.catalog.create(restaurantId, dto, user.sub);
  }

  @Get('items/:id')
  detail(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.catalog.detail(restaurantId, id);
  }

  @Patch('items/:id')
  update(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: UpdateInventoryItemDto,
  ) {
    return this.catalog.update(restaurantId, id, dto);
  }

  @Delete('items/:id')
  archive(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.catalog.archive(restaurantId, id);
  }

  @Post('items/:id/restore')
  @HttpCode(HttpStatus.OK)
  restore(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.catalog.restore(restaurantId, id);
  }

  @Post('items/:id/receive')
  @HttpCode(HttpStatus.OK)
  async receive(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ReceiveStockDto,
  ) {
    await this.ledger.receive(restaurantId, id, dto, user.sub);
    return this.catalog.detail(restaurantId, id);
  }

  @Post('items/:id/waste')
  @HttpCode(HttpStatus.OK)
  async waste(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: LogWasteDto,
  ) {
    await this.ledger.logWaste(restaurantId, id, dto, user.sub);
    return this.catalog.detail(restaurantId, id);
  }

  @Post('items/:id/adjust')
  @HttpCode(HttpStatus.OK)
  async adjust(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AdjustStockDto,
  ) {
    await this.ledger.adjust(restaurantId, id, dto, user.sub);
    return this.catalog.detail(restaurantId, id);
  }

  // --- Shopping list ---------------------------------------------------------------

  @Get('shopping-list')
  shoppingList(@CurrentTenant() restaurantId: string) {
    return this.catalog.shoppingList(restaurantId);
  }

  @Get('shopping-list/pdf')
  async shoppingListPdf(@CurrentTenant() restaurantId: string) {
    const pdf = await renderShoppingListPdf(
      await this.catalog.shoppingList(restaurantId),
    );
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="shopping-list-${new Date().toISOString().slice(0, 10)}.pdf"`,
    });
  }

  // --- Suppliers -------------------------------------------------------------------

  @Get('suppliers')
  listSuppliers(@CurrentTenant() restaurantId: string) {
    return this.suppliers.list(restaurantId);
  }

  @Post('suppliers')
  createSupplier(
    @CurrentTenant() restaurantId: string,
    @Body() dto: UpsertSupplierDto,
  ) {
    return this.suppliers.create(restaurantId, dto);
  }

  @Patch('suppliers/:id')
  updateSupplier(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.suppliers.update(restaurantId, id, dto);
  }

  @Delete('suppliers/:id')
  archiveSupplier(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.suppliers.archive(restaurantId, id);
  }
}

@ApiTags('inventory (admin)')
@ApiBearerAuth()
@Controller('admin/inventory')
@Roles(UserRole.RESTAURANT_ADMIN)
@UseGuards(InventoryFeatureGuard)
export class InventoryReportsController {
  constructor(private readonly reports: InventoryReportsService) {}

  @Get('reports')
  report(@CurrentTenant() restaurantId: string, @Query() q: ReportQueryDto) {
    return this.reports.report(restaurantId, q.range ?? '30d');
  }

  /** AI-phase stub: projected run-out times (contract only for now). */
  @Get('forecast')
  forecast() {
    return this.reports.forecast();
  }
}

/** Menu editor "Tracking" section (owner/manager). */
@ApiTags('inventory (admin)')
@ApiBearerAuth()
@Controller('admin/menu/items')
@Roles(UserRole.RESTAURANT_ADMIN)
@UseGuards(InventoryFeatureGuard)
export class MenuTrackingController {
  constructor(private readonly catalog: InventoryCatalogService) {}

  @Get(':id/tracking')
  get(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.catalog.tracking(restaurantId, id);
  }

  @Put(':id/tracking')
  update(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateTrackingDto,
  ) {
    return this.catalog.updateTracking(restaurantId, id, dto, user.sub);
  }
}

/**
 * Kitchen stock screen: view, log waste, receive deliveries, set today's
 * portions. No costs, thresholds, recipes or suppliers (those are admin
 * routes above, 403 for KITCHEN).
 */
@ApiTags('inventory (kitchen)')
@ApiBearerAuth()
@Controller('kitchen/stock')
@Roles(UserRole.KITCHEN, UserRole.RESTAURANT_ADMIN)
@UseGuards(InventoryFeatureGuard)
export class KitchenStockController {
  constructor(
    private readonly catalog: InventoryCatalogService,
    private readonly ledger: InventoryService,
  ) {}

  @Get()
  view(@CurrentTenant() restaurantId: string) {
    return this.catalog.kitchenView(restaurantId);
  }

  @Post('items/:id/waste')
  @HttpCode(HttpStatus.OK)
  async waste(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: LogWasteDto,
  ) {
    await this.ledger.logWaste(restaurantId, id, dto, user.sub);
    return this.catalog.kitchenView(restaurantId);
  }

  @Post('items/:id/receive')
  @HttpCode(HttpStatus.OK)
  async receive(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ReceiveStockDto,
  ) {
    // The kitchen books quantities only; prices stay with owner/manager.
    await this.ledger.receive(
      restaurantId,
      id,
      { qty: dto.qty, note: dto.note },
      user.sub,
    );
    return this.catalog.kitchenView(restaurantId);
  }

  @Put('dishes/:menuItemId/portions')
  async setPortions(
    @CurrentTenant() restaurantId: string,
    @CurrentUser() user: JwtPayload,
    @Param('menuItemId') menuItemId: string,
    @Body() dto: SetPortionsDto,
  ) {
    await this.ledger.setPortions(
      restaurantId,
      menuItemId,
      dto.portions,
      user.sub,
    );
    return this.catalog.kitchenView(restaurantId);
  }
}
