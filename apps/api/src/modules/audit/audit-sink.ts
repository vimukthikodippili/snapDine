import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

// Request-level entries are written off the request path: queued in memory,
// flushed in batches. Behind this small interface so a BullMQ/Redis sink can
// replace it (set REDIS_URL) without touching callers.
//
//  - flush every FLUSH_MS or BATCH rows, whichever first;
//  - a failed batch retries with backoff (RETRIES times), then each row is
//    written alone (one bad row must not sink the batch), then dead-lettered;
//  - a full queue or shutdown falls back to writing directly;
//  - audit_write_failures counts rows that could not be written at all.

type Row = Prisma.AuditLogCreateManyInput;
export type FlushListener = (rows: Row[]) => void;

const FLUSH_MS = 250;
const BATCH = 200;
const MAX_QUEUE = 10_000;
const RETRIES = 3;

export interface AuditSinkMetrics {
  queued: number;
  written: number;
  retries: number;
  deadLettered: number;
  /** Rows that could not even be dead-lettered (alert on any increase). */
  audit_write_failures: number;
}

@Injectable()
export class AuditSink implements OnModuleDestroy {
  private readonly logger = new Logger('AuditSink');
  private queue: Row[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;
  private closed = false;
  private readonly listeners: FlushListener[] = [];
  readonly metrics: AuditSinkMetrics = {
    queued: 0,
    written: 0,
    retries: 0,
    deadLettered: 0,
    audit_write_failures: 0,
  };

  constructor(private readonly prisma: PrismaService) {}

  onFlushed(listener: FlushListener): void {
    this.listeners.push(listener);
  }

  enqueue(row: Row): void {
    if (this.closed || this.queue.length >= MAX_QUEUE) {
      // Never drop: write it straight away instead.
      void this.writeBatch([row]);
      return;
    }
    this.queue.push(row);
    this.metrics.queued = this.queue.length;
    if (this.queue.length >= BATCH) void this.flush();
    else this.timer ??= setTimeout(() => void this.flush(), FLUSH_MS);
  }

  /** Writes everything queued so far (tests and shutdown await this). */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.flushing) await this.flushing;
    while (this.queue.length) {
      const batch = this.queue.splice(0, BATCH);
      this.metrics.queued = this.queue.length;
      this.flushing = this.writeBatch(batch);
      await this.flushing;
      this.flushing = null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.closed = true;
    await this.flush();
  }

  private async writeBatch(batch: Row[]): Promise<void> {
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        await this.prisma.auditLog.createMany({
          data: batch,
          skipDuplicates: true,
        });
        this.metrics.written += batch.length;
        this.emit(batch);
        return;
      } catch (error) {
        if (attempt === RETRIES) {
          this.logger.warn(
            { err: error, rows: batch.length },
            'audit batch failed; writing rows one by one',
          );
          break;
        }
        this.metrics.retries++;
        await sleep(100 * 2 ** attempt);
      }
    }
    for (const row of batch) await this.writeOne(row);
  }

  private async writeOne(row: Row): Promise<void> {
    try {
      await this.prisma.auditLog.createMany({
        data: [row],
        skipDuplicates: true,
      });
      this.metrics.written++;
      this.emit([row]);
    } catch (error) {
      await this.deadLetter(row, error);
    }
  }

  private async deadLetter(row: Row, error: unknown): Promise<void> {
    try {
      await this.prisma.auditDeadLetter.create({
        data: {
          payload: JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue,
          error:
            error instanceof Error
              ? error.message.slice(0, 1000)
              : String(error),
          attempts: RETRIES + 1,
        },
      });
      this.metrics.deadLettered++;
      this.logger.error(
        { err: error, action: row.action },
        'audit entry dead-lettered',
      );
    } catch (fatal) {
      this.metrics.audit_write_failures++;
      // The metric + this log line are what monitoring alerts on.
      this.logger.error(
        {
          err: fatal,
          audit_write_failures: this.metrics.audit_write_failures,
          row: { action: row.action, restaurantId: row.restaurantId },
        },
        'audit_write_failures: entry could not be written or dead-lettered',
      );
    }
  }

  private emit(rows: Row[]): void {
    for (const l of this.listeners) {
      try {
        l(rows);
      } catch {
        // listeners are best-effort
      }
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
