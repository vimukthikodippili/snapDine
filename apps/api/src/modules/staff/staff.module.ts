import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TablesModule } from '../tables/tables.module';
import { UsersModule } from '../users/users.module';
import {
  InvitesController,
  StaffAdminsController,
  StaffController,
} from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  imports: [AuthModule, UsersModule, TablesModule],
  // StaffAdminsController before StaffController: its static `admins/...`
  // paths must win over StaffController's `:id` routes.
  controllers: [StaffAdminsController, StaffController, InvitesController],
  providers: [StaffService],
})
export class StaffModule {}
