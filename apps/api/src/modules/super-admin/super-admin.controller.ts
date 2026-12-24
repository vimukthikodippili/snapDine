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
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  BillingStatus,
  EXTEND_TRIAL_MAX_DAYS,
  JwtPayload,
  PlanCode,
  SUPER_ADMIN_SORTS,
  type SuperAdminSort,
  UserRole,
} from '@snapdine/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { SuperAdminService } from './super-admin.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ListRestaurantsQuery {
  @IsOptional()
  @IsEnum(BillingStatus)
  status?: BillingStatus;

  @IsOptional()
  @IsEnum(PlanCode)
  plan?: PlanCode;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsIn(SUPER_ADMIN_SORTS)
  sort?: SuperAdminSort;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  dir?: 'asc' | 'desc';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class SupportActionDto {
  /** Why — required for the audit log. */
  @Transform(trim)
  @IsString()
  @Length(3, 500, { message: 'Please give a reason (3–500 characters).' })
  reason!: string;
}

export class ExtendTrialDto extends SupportActionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(EXTEND_TRIAL_MAX_DAYS)
  days!: number;
}

export class SupportChangePlanDto extends SupportActionDto {
  @IsString()
  @Length(1, 64)
  planId!: string;
}

// Platform back-office. SUPER_ADMIN tokens carry no restaurant, so the
// subscription guard never applies here.
@ApiTags('super-admin')
@ApiBearerAuth()
@Controller('super-admin')
@Roles(UserRole.SUPER_ADMIN)
export class SuperAdminController {
  constructor(private readonly superAdmin: SuperAdminService) {}

  @Get('plans')
  plans() {
    return this.superAdmin.plans();
  }

  @Get('restaurants')
  list(@Query() query: ListRestaurantsQuery) {
    return this.superAdmin.list(query);
  }

  @Get('restaurants/:id')
  detail(@Param('id') id: string) {
    return this.superAdmin.detail(id);
  }

  @Post('restaurants/:id/suspend')
  @HttpCode(HttpStatus.OK)
  suspend(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SupportActionDto,
  ) {
    return this.superAdmin.suspend(admin, id, dto.reason);
  }

  @Post('restaurants/:id/reactivate')
  @HttpCode(HttpStatus.OK)
  reactivate(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SupportActionDto,
  ) {
    return this.superAdmin.reactivate(admin, id, dto.reason);
  }

  @Post('restaurants/:id/extend-trial')
  @HttpCode(HttpStatus.OK)
  extendTrial(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ExtendTrialDto,
  ) {
    return this.superAdmin.extendTrial(admin, id, dto.days, dto.reason);
  }

  @Post('restaurants/:id/change-plan')
  @HttpCode(HttpStatus.OK)
  changePlan(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SupportChangePlanDto,
  ) {
    return this.superAdmin.changePlan(admin, id, dto.planId, dto.reason);
  }
}
