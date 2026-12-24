import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { AuditLiveService } from './audit-live.service';
import { AuditPartitionsService } from './audit-partitions.service';
import { AuditQueryService } from './audit-query.service';
import { AuditViewGuard } from './audit-scope';
import { AuditSettingsService } from './audit-settings.service';
import {
  AuditController,
  AuditSettingsController,
  MyActivityController,
} from './audit.controller';

// Module 12 — reading the trail: the activity log API, owner settings and
// the live feed. (Capture lives in the global AuditModule.)
@Module({
  imports: [RealtimeModule],
  controllers: [AuditController, MyActivityController, AuditSettingsController],
  providers: [
    AuditQueryService,
    AuditSettingsService,
    AuditViewGuard,
    AuditLiveService,
    AuditPartitionsService,
  ],
  exports: [AuditQueryService, AuditSettingsService],
})
export class AuditFeatureModule {}
