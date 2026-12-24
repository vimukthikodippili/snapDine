import { Global, Module } from '@nestjs/common';
import { BillingAccessService } from './billing-access.service';
import { PlanLimitsService } from './plan-limits.service';

// Global and Prisma-only, so auth guards, tables, staff and the realtime
// gateway can ask "may this restaurant use SnapDine?" without depending on
// (and cycling through) the billing module itself.
@Global()
@Module({
  providers: [BillingAccessService, PlanLimitsService],
  exports: [BillingAccessService, PlanLimitsService],
})
export class BillingAccessModule {}
