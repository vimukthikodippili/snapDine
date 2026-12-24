import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

/** Months ahead that must always exist, so an insert never lands in DEFAULT. */
const MONTHS_AHEAD = 2;

/**
 * Keeps the monthly audit_log partitions ahead of the clock. The SQL function
 * (SECURITY DEFINER, from the migration) is idempotent, so several API
 * instances running it at once is harmless. Rows that ever reach
 * audit_log_default still work; they are just not pruned as efficiently.
 */
@Injectable()
export class AuditPartitionsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuditPartitionsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ensure();
  }

  @Cron('0 5 0 * * *', { name: 'audit-partitions' })
  async ensure(): Promise<boolean> {
    try {
      // The function returns void: executeRaw, not queryRaw.
      await this.prisma
        .$executeRaw`SELECT audit_ensure_partitions(${MONTHS_AHEAD}::int)`;
      return true;
    } catch (err) {
      // Never block startup: the DEFAULT partition still accepts rows.
      this.logger.error({ err }, 'Could not ensure audit log partitions');
      return false;
    }
  }
}
