import { Module } from '@nestjs/common';
import {
  PlatformRestaurantsController,
  RestaurantController,
} from './restaurants.controller';
import { RestaurantSettingsService } from './restaurant-settings.service';
import { RestaurantsService } from './restaurants.service';

@Module({
  controllers: [RestaurantController, PlatformRestaurantsController],
  providers: [RestaurantsService, RestaurantSettingsService],
  exports: [RestaurantsService],
})
export class RestaurantsModule {}
