import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ClsModule } from 'nestjs-cls';
import { AuditContext } from './audit-context';
import { AuditRequestLogger } from './audit-request.logger';
import { AuditRouteGuard } from './audit-route.guard';
import { AuditSink } from './audit-sink';
import { AuditContextMiddleware } from './audit.middleware';
import { AuditService } from './audit.service';

// The capture layer (Module 12). Global: any module can inject AuditService
// without importing this one. The query API, alerts and jobs live in
// AuditFeatureModule.
@Global()
@Module({
  imports: [ClsModule.forRoot({ global: true })],
  providers: [
    AuditContext,
    AuditSink,
    AuditService,
    AuditRequestLogger,
    AuditRouteGuard,
  ],
  exports: [
    AuditContext,
    AuditSink,
    AuditService,
    AuditRequestLogger,
    AuditRouteGuard,
  ],
})
export class AuditModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(AuditContextMiddleware).forRoutes('*');
  }
}
