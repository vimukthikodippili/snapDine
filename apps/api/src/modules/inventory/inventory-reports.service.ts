import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  InventoryForecast,
  InventoryReport,
  InventoryReportRange,
  InventoryUnit,
  MenuTrackingMode,
  WasteReason,
} from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { D, fmtQty, ZERO } from './stock-math';

const RANGE_DAYS: Record<InventoryReportRange, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

/**
 * Usage (sales net of reversals), waste, stock value and food cost %. Costs
 * use each movement's unitCost snapshot, so past reports don't change when
 * a price changes today.
 */
@Injectable()
export class InventoryReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async report(
    restaurantId: string,
    range: InventoryReportRange,
  ): Promise<InventoryReport> {
    const since = new Date(Date.now() - RANGE_DAYS[range] * 86_400_000);
    const [restaurant, usageRows, wasteRows, items, dishes] = await Promise.all(
      [
        this.prisma.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: { currency: true },
        }),
        this.prisma.$queryRaw<
          Array<{ id: string; qty: Prisma.Decimal; cost: Prisma.Decimal }>
        >`
        SELECT "inventoryItemId" AS id, -SUM("qtyDelta") AS qty, -SUM("qtyDelta" * "unitCost") AS cost
        FROM "StockMovement"
        WHERE "restaurantId" = ${restaurantId} AND "inventoryItemId" IS NOT NULL
          AND type IN ('SALE', 'REVERSAL') AND "createdAt" >= ${since}
        GROUP BY "inventoryItemId"`,
        this.prisma.$queryRaw<
          Array<{
            id: string;
            reason: string | null;
            qty: Prisma.Decimal;
            cost: Prisma.Decimal;
            n: bigint;
          }>
        >`
        SELECT "inventoryItemId" AS id, "wasteReason"::text AS reason, -SUM("qtyDelta") AS qty,
               -SUM("qtyDelta" * "unitCost") AS cost, COUNT(*) AS n
        FROM "StockMovement"
        WHERE "restaurantId" = ${restaurantId} AND "inventoryItemId" IS NOT NULL
          AND type = 'WASTE' AND "createdAt" >= ${since}
        GROUP BY "inventoryItemId", "wasteReason"`,
        this.prisma.inventoryItem.findMany({
          where: { restaurantId },
          select: {
            id: true,
            name: true,
            unit: true,
            currentQty: true,
            costPerUnit: true,
            isActive: true,
          },
        }),
        this.prisma.menuItem.findMany({
          where: {
            restaurantId,
            archivedAt: null,
            trackingMode: MenuTrackingMode.RECIPE,
          },
          select: {
            id: true,
            name: true,
            price: true,
            recipeLines: {
              select: {
                qtyPerPortion: true,
                inventoryItem: { select: { costPerUnit: true } },
              },
            },
          },
        }),
      ],
    );
    const byId = new Map(items.map((i) => [i.id, i]));
    const named = (id: string) => {
      const i = byId.get(id);
      return {
        itemId: id,
        name: i?.name ?? 'Unknown',
        unit: (i?.unit ?? 'PCS') as InventoryUnit,
      };
    };

    const stockValue = items
      .filter((i) => i.isActive && D(i.currentQty).gt(0))
      .reduce((s, i) => s.add(D(i.currentQty).mul(i.costPerUnit)), ZERO);

    const usage = usageRows
      .filter((r) => D(r.qty).gt(0))
      .map((r) => ({
        ...named(r.id),
        qty: fmtQty(r.qty),
        cost: D(r.cost).toFixed(2),
      }))
      .sort((a, b) => D(b.cost).cmp(a.cost));

    const reasons = new Map<
      WasteReason,
      { cost: Prisma.Decimal; count: number }
    >();
    const wasteItems = new Map<
      string,
      { qty: Prisma.Decimal; cost: Prisma.Decimal }
    >();
    let wasteTotal = ZERO;
    for (const r of wasteRows) {
      const reason = (r.reason ?? WasteReason.OTHER) as WasteReason;
      const prev = reasons.get(reason) ?? { cost: ZERO, count: 0 };
      reasons.set(reason, {
        cost: prev.cost.add(r.cost),
        count: prev.count + Number(r.n),
      });
      const pi = wasteItems.get(r.id) ?? { qty: ZERO, cost: ZERO };
      wasteItems.set(r.id, {
        qty: pi.qty.add(r.qty),
        cost: pi.cost.add(r.cost),
      });
      wasteTotal = wasteTotal.add(r.cost);
    }

    const foodCost = dishes
      .map((d) => {
        const cost = d.recipeLines.reduce(
          (s, l) => s.add(D(l.qtyPerPortion).mul(l.inventoryItem.costPerUnit)),
          ZERO,
        );
        const price = D(d.price);
        return {
          menuItemId: d.id,
          name: d.name,
          price: price.toFixed(2),
          recipeCost: cost.toFixed(2),
          percent: price.gt(0)
            ? cost.div(price).mul(100).toDecimalPlaces(1).toNumber()
            : 0,
        };
      })
      .sort((a, b) => b.percent - a.percent);

    return {
      range,
      currency: restaurant.currency,
      stockValue: stockValue.toFixed(2),
      usage,
      waste: {
        totalCost: wasteTotal.toFixed(2),
        byReason: [...reasons.entries()]
          .map(([reason, v]) => ({
            reason,
            cost: v.cost.toFixed(2),
            count: v.count,
          }))
          .sort((a, b) => D(b.cost).cmp(a.cost)),
        byItem: [...wasteItems.entries()]
          .map(([id, v]) => ({
            ...named(id),
            qty: fmtQty(v.qty),
            cost: v.cost.toFixed(2),
          }))
          .sort((a, b) => D(b.cost).cmp(a.cost)),
      },
      foodCost,
    };
  }

  /**
   * AI-phase hook. The contract is fixed now ("Chicken will run out around
   * 7:30 pm", from 14 days of hourly consumption); the model comes later.
   */
  forecast(): InventoryForecast {
    return { status: 'COMING_SOON', items: [] };
  }
}
