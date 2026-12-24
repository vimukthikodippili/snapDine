import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  HealthCheck,
  HealthCheckService,
  PrismaHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditSink } from '../audit/audit-sink';
import { Public } from '../auth/decorators/public.decorator';

// Liveness/readiness probe for load balancers and container orchestrators.
// Served outside the /api/v1 prefix at GET /health; 503 when the DB is down.
@ApiTags('health')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaHealth: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
    private readonly auditSink: AuditSink,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      () =>
        this.prismaHealth.pingCheck('database', this.prisma, { timeout: 1500 }),
    ]);
  }

  /**
   * Readiness plus counters for monitoring. Alert on a rising
   * audit_write_failures (entries that reached the dead-letter table).
   * Counts only: nothing tenant-specific is exposed.
   */
  @Get('details')
  @HealthCheck()
  async details() {
    const result = await this.check();
    return { ...result, metrics: { audit: { ...this.auditSink.metrics } } };
  }
}
