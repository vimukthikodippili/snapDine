import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@snapdine/types';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { RestaurantSettingsService } from './restaurant-settings.service';
import { RestaurantsService } from './restaurants.service';

// Restaurant staff only ever see their *own* restaurant: there is no
// `:id` parameter here, the id comes from the verified token.
@ApiTags('restaurant')
@ApiBearerAuth()
@Controller('admin/restaurant')
@Roles(
  UserRole.RESTAURANT_ADMIN,
  UserRole.WAITER,
  UserRole.KITCHEN,
  UserRole.CASHIER,
)
export class RestaurantController {
  constructor(private readonly settings: RestaurantSettingsService) {}

  @Get()
  findMine(@CurrentTenant() restaurantId: string) {
    return this.settings.get(restaurantId);
  }

  // Managers (non-owner admins) may edit the profile — it's day-to-day
  // operations. Billing/subscription settings live elsewhere (owner-only).
  @Patch()
  @Roles(UserRole.RESTAURANT_ADMIN)
  update(
    @CurrentTenant() restaurantId: string,
    @Body() dto: UpdateRestaurantDto,
  ) {
    return this.settings.update(restaurantId, dto);
  }
}

// Platform (SUPER_ADMIN) operations across all tenants.
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/restaurants')
@Roles(UserRole.SUPER_ADMIN)
export class PlatformRestaurantsController {
  constructor(private readonly restaurantsService: RestaurantsService) {}

  @Post()
  create(@Body() dto: CreateRestaurantDto) {
    return this.restaurantsService.create(dto);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.restaurantsService.findById(id);
  }
}
