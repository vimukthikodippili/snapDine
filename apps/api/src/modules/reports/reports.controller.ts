import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { UserRole } from '@snapdine/types';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReportsService } from './reports.service';

// Shapes only; calendar validity, ordering and span are checked by
// ReportsService so they share the REPORT_RANGE_INVALID code.
class RangeQuery {
  /** Restaurant-local start date, inclusive (YYYY-MM-DD). */
  @IsString()
  from!: string;

  /** Restaurant-local end date, inclusive (YYYY-MM-DD). */
  @IsString()
  to!: string;
}

class SalesQuery extends RangeQuery {
  @IsOptional()
  @IsIn(['day', 'hour'])
  granularity: 'day' | 'hour' = 'day';
}

class TopItemsQuery extends RangeQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 10;
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller('admin/reports')
@Roles(UserRole.RESTAURANT_ADMIN)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** Dashboard headline stats for the restaurant's current local day. */
  @Get('today')
  today(@CurrentTenant() restaurantId: string) {
    return this.reports.today(restaurantId);
  }

  @Get('sales')
  sales(@CurrentTenant() restaurantId: string, @Query() q: SalesQuery) {
    return this.reports.sales(restaurantId, q, q.granularity);
  }

  @Get('top-items')
  topItems(@CurrentTenant() restaurantId: string, @Query() q: TopItemsQuery) {
    return this.reports.topItems(restaurantId, q, q.limit);
  }

  @Get('staff')
  staff(@CurrentTenant() restaurantId: string, @Query() q: RangeQuery) {
    return this.reports.staff(restaurantId, q);
  }
}
