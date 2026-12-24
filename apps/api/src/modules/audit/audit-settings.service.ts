import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AuditAlertChannel,
  AuditCategory,
  AuditSettingsView,
  AuditThresholds,
  AuditVerifyResult,
  DEFAULT_AUDIT_THRESHOLDS,
  DEFAULT_MANAGER_CATEGORIES,
} from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditRequestLogger } from './audit-request.logger';
import { AuditService } from './audit.service';
import { UpdateAuditSettingsDto } from './dto/audit.dto';
import { diffFields } from './lib/diff';

export function thresholdsOf(
  raw: Prisma.JsonValue | undefined | null,
): AuditThresholds {
  const stored =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Partial<AuditThresholds>)
      : {};
  return { ...DEFAULT_AUDIT_THRESHOLDS, ...stored };
}

@Injectable()
export class AuditSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly requests: AuditRequestLogger,
  ) {}

  /** Settings row, created with defaults on first use. */
  async row(restaurantId: string) {
    return (
      (await this.prisma.auditSettings.findUnique({
        where: { restaurantId },
      })) ??
      (await this.prisma.auditSettings.upsert({
        where: { restaurantId },
        create: {
          restaurantId,
          managerCategories: [...DEFAULT_MANAGER_CATEGORIES],
        },
        update: {},
      }))
    );
  }

  async view(restaurantId: string): Promise<AuditSettingsView> {
    const [s, plan] = await Promise.all([
      this.row(restaurantId),
      this.prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: {
          subscriptionPlan: {
            select: {
              auditRetentionDays: true,
              auditExportEnabled: true,
              auditAlertsEnabled: true,
            },
          },
        },
      }),
    ]);
    const p = plan?.subscriptionPlan;
    return {
      managerCategories: s.managerCategories as AuditCategory[],
      alertsEnabled: s.alertsEnabled,
      alertEmail: s.alertEmail,
      alertChannels: s.alertChannels as AuditAlertChannel[],
      thresholds: thresholdsOf(s.thresholds),
      extraLoggedReads: s.extraLoggedReads,
      plan: {
        retentionDays: p?.auditRetentionDays ?? 30,
        exportEnabled: p?.auditExportEnabled ?? false,
        alertsEnabled: p?.auditAlertsEnabled ?? false,
      },
      lastVerify:
        (s.lastVerifyResult as unknown as AuditVerifyResult | null) ?? null,
    };
  }

  async update(
    restaurantId: string,
    dto: UpdateAuditSettingsDto,
  ): Promise<AuditSettingsView> {
    const before = await this.row(restaurantId);
    const thresholds = dto.thresholds
      ? {
          ...thresholdsOf(before.thresholds),
          ...stripUndefined(dto.thresholds),
        }
      : undefined;
    await this.prisma.$transaction(async (tx) => {
      const after = await tx.auditSettings.update({
        where: { restaurantId },
        data: {
          ...(dto.managerCategories
            ? { managerCategories: [...new Set(dto.managerCategories)] }
            : {}),
          ...(dto.alertsEnabled !== undefined
            ? { alertsEnabled: dto.alertsEnabled }
            : {}),
          ...(dto.alertEmail !== undefined
            ? { alertEmail: dto.alertEmail || null }
            : {}),
          ...(dto.alertChannels
            ? { alertChannels: [...new Set(dto.alertChannels)] }
            : {}),
          ...(thresholds
            ? { thresholds: thresholds as unknown as Prisma.InputJsonValue }
            : {}),
          ...(dto.extraLoggedReads
            ? { extraLoggedReads: [...new Set(dto.extraLoggedReads)] }
            : {}),
        },
      });
      const fields = [
        'managerCategories',
        'alertsEnabled',
        'alertEmail',
        'alertChannels',
        'thresholds',
        'extraLoggedReads',
      ];
      const changes = diffFields(
        before as unknown as Record<string, unknown>,
        after as unknown as Record<string, unknown>,
        { fields },
      );
      if (Object.keys(changes).length) {
        await this.audit.record(
          {
            category: AuditCategory.SECURITY,
            action: 'settings.audit_changed',
            restaurantId,
            entity: {
              type: 'AuditSettings',
              id: restaurantId,
              label: 'Activity log settings',
            },
            changes,
          },
          { db: tx },
        );
      }
    });
    this.requests.forgetExtraReads(restaurantId);
    return this.view(restaurantId);
  }

  async saveVerifyResult(
    restaurantId: string,
    result: AuditVerifyResult,
  ): Promise<void> {
    await this.row(restaurantId);
    await this.prisma.auditSettings.update({
      where: { restaurantId },
      data: {
        lastVerifiedAt: new Date(result.checkedAt),
        lastVerifyResult: result as unknown as Prisma.InputJsonValue,
      },
    });
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}
