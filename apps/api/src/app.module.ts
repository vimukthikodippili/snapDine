import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppThrottlerGuard } from './common/guards/app-throttler.guard';
import { buildLoggerParams } from './common/logging/logger.config';
import appConfig from './config/app.config';
import authConfig from './config/auth.config';
import mailConfig from './config/mail.config';
import storageConfig from './config/storage.config';
import { AppConfig } from './config/config.type';
import { envValidationSchema } from './config/env-validation.schema';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from './modules/auth/guards/roles.guard';
import { BillingAccessModule } from './modules/billing/access/billing-access.module';
import { SubscriptionGuard } from './modules/billing/access/subscription.guard';
import { BillingModule } from './modules/billing/billing.module';
import { SuperAdminModule } from './modules/super-admin/super-admin.module';
import { HealthModule } from './modules/health/health.module';
import { MailModule } from './modules/mail/mail.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { MenuModule } from './modules/menu/menu.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OrdersModule } from './modules/orders/orders.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PosModule } from './modules/pos/pos.module';
import { WaiterModule } from './modules/waiter/waiter.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { MarketplaceModule } from './modules/marketplace/marketplace.module';
import { ReportsModule } from './modules/reports/reports.module';
import { RestaurantsModule } from './modules/restaurants/restaurants.module';
import { StaffModule } from './modules/staff/staff.module';
import { StorageModule } from './modules/storage/storage.module';
import { TablesModule } from './modules/tables/tables.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuditFeatureModule } from './modules/audit/audit-feature.module';
import { AuditRouteGuard } from './modules/audit/audit-route.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, authConfig, storageConfig, mailConfig],
      validationSchema: envValidationSchema,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        buildLoggerParams({
          pretty: config.get<AppConfig>('app')!.nodeEnv === 'development',
          level: config.get<string>('LOG_LEVEL') ?? 'info',
        }),
    }),
    // Lenient global default; sensitive endpoints tighten it with @Throttle.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }]),
    PrismaModule,
    AuditModule,
    BillingAccessModule,
    StorageModule,
    MailModule,
    HealthModule,
    AuthModule,
    UsersModule,
    StaffModule,
    RestaurantsModule,
    TablesModule,
    MenuModule,
    OrdersModule,
    NotificationsModule,
    InventoryModule,
    PosModule,
    RealtimeModule,
    ReportsModule,
    PaymentsModule,
    WaiterModule,
    ReviewsModule,
    MarketplaceModule,
    BillingModule,
    SuperAdminModule,
    AuditFeatureModule,
  ],
  providers: [
    // Guard order matters: rate-limit first (cheapest, protects the rest),
    // then authenticate, then authorize, then (Module 9) the subscription:
    // a suspended restaurant's staff are refused after we know who they are.
    // Module 12: never refuses; records which handler was reached so even a
    // request rejected by a later guard gets a named audit entry.
    { provide: APP_GUARD, useExisting: AuditRouteGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: SubscriptionGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
