import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  SupplierView,
  UpsertSupplierRequest,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { AuditService } from '../audit/audit.service';
import { omit } from '../audit/lib/diff';
import { PrismaService } from '../../prisma/prisma.service';
import { toSupplierView } from './inventory-catalog.service';

const withCount = {
  _count: { select: { items: { where: { isActive: true } } } },
} as const;

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(restaurantId: string): Promise<SupplierView[]> {
    const rows = await this.prisma.supplier.findMany({
      where: { restaurantId, archivedAt: null },
      include: withCount,
      orderBy: { name: 'asc' },
    });
    return rows.map(toSupplierView);
  }

  async create(
    restaurantId: string,
    dto: UpsertSupplierRequest,
  ): Promise<SupplierView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supplier.create({
        data: {
          restaurantId,
          name: dto.name,
          phone: dto.phone ?? null,
          email: dto.email ?? null,
          notes: dto.notes ?? null,
        },
        include: withCount,
      });
      const after = omit(created, '_count');
      await this.audit.change(tx, { model: 'Supplier', before: null, after });
      return created;
    });
    return toSupplierView(row);
  }

  async update(
    restaurantId: string,
    id: string,
    dto: Partial<UpsertSupplierRequest>,
  ): Promise<SupplierView> {
    const before = await this.find(restaurantId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.supplier.update({
        where: { id },
        data: {
          name: dto.name,
          phone: dto.phone,
          email: dto.email,
          notes: dto.notes,
        },
        include: withCount,
      });
      const after = omit(updated, '_count');
      await this.audit.change(tx, { model: 'Supplier', before, after });
      return updated;
    });
    return toSupplierView(row);
  }

  /** Archive; items keep their history but lose the supplier link. */
  async archive(restaurantId: string, id: string): Promise<SupplierView[]> {
    const before = await this.find(restaurantId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.inventoryItem.updateMany({
        where: { supplierId: id, restaurantId },
        data: { supplierId: null },
      });
      const after = await tx.supplier.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      await this.audit.change(tx, {
        model: 'Supplier',
        before,
        after,
        action: 'inventory.supplier.deleted',
      });
    });
    return this.list(restaurantId);
  }

  private async find(restaurantId: string, id: string) {
    const s = await this.prisma.supplier.findFirst({
      where: { id, restaurantId, archivedAt: null },
    });
    if (!s)
      throw AppException.notFound(
        ErrorCode.SUPPLIER_NOT_FOUND,
        'That supplier doesn’t exist.',
      );
    return s;
  }
}
