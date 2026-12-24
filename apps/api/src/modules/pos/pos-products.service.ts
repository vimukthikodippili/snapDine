import { Injectable } from '@nestjs/common';
import { MenuItem, Prisma, ShiftStatus as DbShiftStatus } from '@prisma/client';
import {
  BusinessType,
  ErrorCode,
  PosCatalog,
  PosConfig,
  PosProduct,
  TaxClass,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryAvailabilityService } from '../inventory/inventory-availability.service';
import { StorageService } from '../storage/storage.service';
import { PERSON, personName, PosActor } from './pos-support';

// Barcodes as scanners send them: digits (EAN/UPC) or Code128 text.
const BARCODE = /^[A-Za-z0-9-]{3,32}$/;

const productSelect = {
  id: true,
  name: true,
  price: true,
  categoryId: true,
  photoKey: true,
  barcode: true,
  sku: true,
  taxClass: true,
  isRetailProduct: true,
  quickKey: true,
  openPrice: true,
  isVegetarian: true,
  variantOf: true,
  variantName: true,
  isAvailable: true,
  trackingMode: true,
  portionsRemaining: true,
  sortOrder: true,
} satisfies Prisma.MenuItemSelect;
type ProductRow = Pick<MenuItem, keyof typeof productSelect>;

@Injectable()
export class PosProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: InventoryAvailabilityService,
    private readonly storage: StorageService,
  ) {}

  async config(restaurantId: string, actor: PosActor): Promise<PosConfig> {
    const [r, registers, me] = await Promise.all([
      this.prisma.restaurant.findUniqueOrThrow({ where: { id: restaurantId } }),
      this.prisma.register.findMany({
        where: { restaurantId },
        orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
        include: {
          shifts: {
            where: { status: DbShiftStatus.OPEN },
            include: { cashier: PERSON },
            take: 1,
          },
        },
      }),
      this.prisma.user.findUnique({
        where: { id: actor.userId },
        select: { pinHash: true },
      }),
    ]);
    return {
      restaurantId,
      restaurantName: r.name,
      currency: r.currency,
      timezone: r.timezone,
      businessType: r.businessType as BusinessType,
      features: {
        tablesEnabled: r.tablesEnabled,
        kitchenEnabled: r.kitchenEnabled,
        qrOrderingEnabled: r.qrOrderingEnabled,
      },
      taxInclusive: r.taxInclusive,
      taxRatePercent: r.taxRatePercent.toFixed(2),
      serviceChargePercent: r.serviceChargePercent.toFixed(2),
      maxCashierDiscountPct: r.maxCashierDiscountPct.toFixed(2),
      receiptHeader: r.receiptHeader,
      receiptFooter: r.receiptFooter,
      payAtCounterEnabled: r.payAtCounterEnabled,
      registers: registers.map((reg) => ({
        id: reg.id,
        name: reg.name,
        code: reg.code,
        isActive: reg.isActive,
        openShift: reg.shifts[0]
          ? {
              id: reg.shifts[0].id,
              cashierName: personName(reg.shifts[0].cashier),
              openedAt: reg.shifts[0].openedAt.toISOString(),
            }
          : null,
      })),
      canApprove: actor.role === UserRole.RESTAURANT_ADMIN,
      hasPin: !!me?.pinHash,
    };
  }

  /** Everything sellable, with live "N left" — the register filters client-side. */
  async catalog(restaurantId: string, q?: string): Promise<PosCatalog> {
    const [categories, items] = await Promise.all([
      this.prisma.menuCategory.findMany({
        where: { restaurantId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true },
      }),
      this.prisma.menuItem.findMany({
        where: {
          restaurantId,
          archivedAt: null,
          isSystem: false,
          ...(q
            ? {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { sku: { equals: q, mode: 'insensitive' } },
                  { barcode: q },
                ],
              }
            : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: productSelect,
      }),
    ]);
    const left = await this.availability.forDishes(
      this.prisma,
      restaurantId,
      items,
    );
    return {
      categories: categories.map((c) => ({ id: c.id, name: c.name })),
      products: items.map((i) => this.toProduct(i, left)),
    };
  }

  /** Exact match only (a scanner never sends a partial code). 404 PRODUCT_NOT_FOUND. */
  async byBarcode(restaurantId: string, code: string): Promise<PosProduct> {
    const trimmed = code.trim();
    if (!BARCODE.test(trimmed)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'That doesn’t look like a barcode.',
        [{ field: 'code', message: 'Letters, digits or -, 3 to 32 long' }],
      );
    }
    const item = await this.prisma.menuItem.findFirst({
      where: {
        restaurantId,
        barcode: trimmed,
        archivedAt: null,
        isSystem: false,
      },
      select: productSelect,
    });
    if (!item) {
      throw AppException.notFound(
        ErrorCode.PRODUCT_NOT_FOUND,
        `No product has the barcode ${trimmed}.`,
      );
    }
    const left = await this.availability.forDishes(this.prisma, restaurantId, [
      item,
    ]);
    return this.toProduct(item, left);
  }

  private toProduct(
    i: ProductRow & { photoKey: string | null },
    left: Map<string, number>,
  ): PosProduct {
    return {
      id: i.id,
      name: i.name,
      price: i.price.toFixed(2),
      categoryId: i.categoryId,
      photoUrl: this.storage.publicUrl(i.photoKey),
      barcode: i.barcode,
      sku: i.sku,
      taxClass: i.taxClass as TaxClass,
      isRetailProduct: i.isRetailProduct,
      quickKey: i.quickKey,
      openPrice: i.openPrice,
      isVegetarian: i.isVegetarian,
      variantOf: i.variantOf,
      variantName: i.variantName,
      isAvailable: i.isAvailable,
      stockLeft: left.has(i.id) ? left.get(i.id)! : null,
    };
  }
}
