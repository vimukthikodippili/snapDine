import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { GuestJwtPayload, REVIEW_COMMENT_MAX, UserRole } from '@snapdine/types';
import {
  CurrentTenant,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { GuestRoute } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { trimString } from '../users/dto/create-staff-user.dto';
import { ReviewsService } from './reviews.service';

export class DishRatingDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  menuItemId!: string;

  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(REVIEW_COMMENT_MAX)
  comment?: string;
}

export class ReviewDto {
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(REVIEW_COMMENT_MAX)
  comment?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DishRatingDto)
  dishes?: DishRatingDto[];
}

@ApiTags('customer')
@ApiBearerAuth()
@Controller('customer/reviews')
@GuestRoute()
export class CustomerReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('state')
  state(@CurrentUser() guest: GuestJwtPayload) {
    return this.reviews.state(guest);
  }

  @Post()
  submit(@CurrentUser() guest: GuestJwtPayload, @Body() dto: ReviewDto) {
    return this.reviews.submit(guest, dto);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/reviews')
@Roles(UserRole.RESTAURANT_ADMIN)
export class AdminReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  recent(
    @CurrentTenant() restaurantId: string,
    @Query('limit') limit?: string,
  ) {
    return this.reviews.recent(restaurantId, Number(limit) || 5);
  }
}
