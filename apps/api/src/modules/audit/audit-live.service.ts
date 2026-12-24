import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AuditCategory } from '@snapdine/types';
import { EventsService } from '../realtime/events.service';
import type { PendingAudit } from './audit-context';
import { AuditService } from './audit.service';

const COALESCE_MS = 400;

// Tells open activity-log screens that something new landed. Writes are
// coalesced per restaurant (a burst of 30 rows is one event) and carry ids
// only: the screen refetches through the scoped API.
@Injectable()
export class AuditLiveService implements OnModuleInit, OnModuleDestroy {
  private readonly buffers = new Map<string, PendingAudit[]>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  onModuleInit(): void {
    this.audit.onWritten((rows) => this.push(rows));
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  private push(rows: PendingAudit[]): void {
    for (const row of rows) {
      const list = this.buffers.get(row.restaurantId) ?? [];
      list.push(row);
      this.buffers.set(row.restaurantId, list);
    }
    this.timer ??= setTimeout(() => this.flush(), COALESCE_MS);
  }

  private flush(): void {
    this.timer = null;
    for (const [restaurantId, rows] of this.buffers) {
      const newest = rows.reduce((a, b) =>
        a.occurredAt > b.occurredAt ? a : b,
      );
      try {
        this.events.emitAuditCreated({
          restaurantId,
          ids: rows.map((r) => r.id).slice(0, 100),
          categories: [
            ...new Set(rows.map((r) => r.category)),
          ] as AuditCategory[],
          newest: newest.occurredAt.toISOString(),
        });
      } catch {
        // No socket server (unit tests, CLI): nothing to tell.
      }
    }
    this.buffers.clear();
  }
}
