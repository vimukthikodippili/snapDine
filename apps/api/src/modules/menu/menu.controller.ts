import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@snapdine/types';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  AvailabilityDto,
  CreateCategoryDto,
  CreateMenuItemDto,
  ReorderDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
} from './dto/menu.dto';
import { MenuService } from './menu.service';

@ApiTags('menu (admin)')
@ApiBearerAuth()
@Controller('admin/menu')
@Roles(UserRole.RESTAURANT_ADMIN)
export class AdminMenuController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  get(
    @CurrentTenant() restaurantId: string,
    @Query('includeArchived', new ParseBoolPipe({ optional: true }))
    includeArchived?: boolean,
  ) {
    return this.menu.getAdminMenu(restaurantId, includeArchived);
  }

  // --- Categories ---
  @Post('categories')
  createCategory(
    @CurrentTenant() restaurantId: string,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.menu.createCategory(restaurantId, dto);
  }

  // Declared before ':id' routes so "order" is never parsed as an id.
  @Put('categories/order')
  @HttpCode(HttpStatus.NO_CONTENT)
  reorderCategories(
    @CurrentTenant() restaurantId: string,
    @Body() dto: ReorderDto,
  ) {
    return this.menu.reorderCategories(restaurantId, dto.ids);
  }

  @Patch('categories/:id')
  updateCategory(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.menu.updateCategory(restaurantId, id, dto);
  }

  @Delete('categories/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteCategory(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
  ) {
    return this.menu.deleteCategory(restaurantId, id);
  }

  @Put('categories/:id/items/order')
  @HttpCode(HttpStatus.NO_CONTENT)
  reorderItems(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: ReorderDto,
  ) {
    return this.menu.reorderItems(restaurantId, id, dto.ids);
  }

  // --- Items ---
  @Post('items')
  createItem(
    @CurrentTenant() restaurantId: string,
    @Body() dto: CreateMenuItemDto,
  ) {
    return this.menu.createItem(restaurantId, dto);
  }

  @Patch('items/:id')
  updateItem(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: UpdateMenuItemDto,
  ) {
    return this.menu.updateItem(restaurantId, id, dto);
  }

  // Also open to the kitchen (Module 4): cooks 86 an item from a KDS ticket
  // without admin access. The rest of the menu stays admin-only.
  @Patch('items/:id/availability')
  @Roles(UserRole.RESTAURANT_ADMIN, UserRole.KITCHEN)
  setAvailability(
    @CurrentTenant() restaurantId: string,
    @Param('id') id: string,
    @Body() dto: AvailabilityDto,
  ) {
    return this.menu.setAvailability(restaurantId, id, dto.isAvailable);
  }

  @Delete('items/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  archiveItem(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.menu.archiveItem(restaurantId, id);
  }

  @Post('items/:id/restore')
  restoreItem(@CurrentTenant() restaurantId: string, @Param('id') id: string) {
    return this.menu.restoreItem(restaurantId, id);
  }
}

@ApiTags('public')
@Public()
@Controller('public/restaurants/:ref/menu')
export class PublicMenuController {
  constructor(private readonly menu: MenuService) {}

  // `ref` = restaurant id (guest menu) or slug (marketplace). no-cache: a
  // sold-out toggle must show up on the very next request (spec Step 6).
  @Get()
  @Header('Cache-Control', 'no-cache')
  get(@Param('ref') ref: string) {
    return this.menu.getPublicMenu(ref);
  }
}
