import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { SuperAdminController } from './super-admin.controller';
import { SuperAdminService } from './super-admin.service';

// Module 9: the platform back-office (restaurants, plans, billing support).
@Module({
  imports: [BillingModule],
  controllers: [SuperAdminController],
  providers: [SuperAdminService],
})
export class SuperAdminModule {}
