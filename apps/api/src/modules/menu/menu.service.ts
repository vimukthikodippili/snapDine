import { Injectable } from '@nestjs/common';
import { MenuCategory, MenuItem, Prisma } from '@prisma/client';
import {
  MenuItemRating,
  RATING_MIN_COUNT,
  AdminMenu,
  AdminMenuCategory,
  AdminMenuItem,
  ErrorCode,
  TaxClass,
  MenuTrackingMode,
  UnavailableReason,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingAccessService } from '../billing/access/billing-access.service';
import { InventoryAvailabilityService } from '../inventory/inventory-availability.service';
import {
  InventoryMenuSyncService,
  MenuDisplaySettings,
  publicDishState,
} from '../inventory/inventory-menu-sync.service';
import { AuditService } from '../audit/audit.service';
import { omit } from '../audit/lib/diff';
import { EventsService } from '../realtime/events.service';
import { StorageService } from '../storage/storage.service';
import {
  CreateCategoryDto,
  CreateMenuItemDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
} from './dto/menu.dto';

export interface PublicMenuItem {
  id: string;
  name: string;
  description: string | null;
  price: string;
  photoUrl: string | null;
  isVegetarian: boolean;
  allergens: string[];
  /** Guest ratings (Module 6); null until RATING_MIN_COUNT people rated it. */
  rating: MenuItemRating | null;
  /** Module 10: auto-86'd by inventory — shown greyed out, can't be ordered. */
  soldOut: boolean;
  /** Module 10: "Only N left" (set only at/below the restaurant's threshold). */
  portionsLeft: number | null;
}

export interface PublicMenuCategory {
  id: string | null; // null = items not assigned to any category
  name: string;
  items: PublicMenuItem[];
}

export interface PublicMenu {
  restaurant: {
    id: string;
    slug: string;
    name: string;
    logoUrl: string | null;
    currency: string;
  };
  categories: PublicMenuCategory[];
}

const itemOrder: Prisma.MenuItemOrderByWithRelationInput[] = [
  { sortOrder: 'asc' },
  { name: 'asc' },
];

// Module 11 product fields, shared by create and update.
function productFields(dto: {
  barcode?: string | null;
  sku?: string | null;
  taxClass?: TaxClass;
  isRetailProduct?: boolean;
  quickKey?: boolean;
  openPrice?: boolean;
}) {
  return {
    ...(dto.barcode !== undefined ? { barcode: dto.barcode || null } : {}),
    ...(dto.sku !== undefined ? { sku: dto.sku || null } : {}),
    taxClass: dto.taxClass,
    isRetailProduct: dto.isRetailProduct,
    quickKey: dto.quickKey,
    openPrice: dto.openPrice,
  };
}

/** 409 BARCODE_TAKEN instead of a raw unique-constraint error. */
const barcodeTaken = (barcode?: string | null) => (error: unknown) => {
  if (barcode && isUniqueViolation(error)) {
    throw AppException.conflict(
      ErrorCode.BARCODE_TAKEN,
      `Another product already has the barcode ${barcode}.`,
      [{ field: 'barcode', message: 'Already used' }],
    );
  }
  throw error;
};

@Injectable()
export class MenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly events: EventsService,
    private readonly billingAccess: BillingAccessService,
    private readonly availability: InventoryAvailabilityService,
    private readonly menuSync: InventoryMenuSyncService,
    private readonly audit: AuditService,
  ) {}

  // --- Admin: read -------------------------------------------------------------

  async getAdminMenu(
    restaurantId: string,
    includeArchived = false,
  ): Promise<AdminMenu> {
    // The hidden "Quick sale" helper (Module 11) is never an admin's to edit.
    const archived = includeArchived
      ? { isSystem: false }
      : { archivedAt: null, isSystem: false };
    const [categories, uncategorized] = await Promise.all([
      this.prisma.menuCategory.findMany({
        where: { restaurantId },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { menuItems: { where: archived, orderBy: itemOrder } },
      }),
      this.prisma.menuItem.findMany({
        where: { restaurantId, categoryId: null, ...archived },
        orderBy: itemOrder,
      }),
    ]);
    return {
      categories: categories.map((c) => this.toAdminCategory(c, c.menuItems)),
      uncategorized: uncategorized.map((i) => this.toAdminItem(i)),
    };
  }

  // --- Admin: categories ---------------------------------------------------------

  async createCategory(
    restaurantId: string,
    dto: CreateCategoryDto,
  ): Promise<AdminMenuCategory> {
    await this.assertCategoryNameFree(restaurantId, dto.name);
    const last = await this.prisma.menuCategory.aggregate({
      where: { restaurantId },
      _max: { sortOrder: true },
    });
    const category = await this.prisma.$transaction(async (tx) => {
      const created = await tx.menuCategory.create({
        data: {
          restaurantId,
          name: dto.name,
          sortOrder: (last._max.sortOrder ?? -1) + 1,
        },
      });
      await this.audit.change(tx, {
        model: 'MenuCategory',
        before: null,
        after: created,
      });
      return created;
    });
    return this.toAdminCategory(category, []);
  }

  async updateCategory(
    restaurantId: string,
    categoryId: string,
    dto: UpdateCategoryDto,
  ): Promise<AdminMenuCategory> {
    const before = await this.findCategory(restaurantId, categoryId);
    if (dto.name)
      await this.assertCategoryNameFree(restaurantId, dto.name, categoryId);
    const category = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.menuCategory.update({
        where: { id: categoryId },
        data: { name: dto.name, isActive: dto.isActive },
        include: {
          menuItems: { where: { archivedAt: null }, orderBy: itemOrder },
        },
      });
      const after = omit(updated, 'menuItems');
      await this.audit.change(tx, { model: 'MenuCategory', before, after });
      return updated;
    });
    return this.toAdminCategory(category, category.menuItems);
  }

  // Only empty categories can be deleted, so a click can never silently
  // pull dishes off the menu. Archived items are detached (kept for history).
  async deleteCategory(
    restaurantId: string,
    categoryId: string,
  ): Promise<void> {
    const category = await this.findCategory(restaurantId, categoryId);
    const live = await this.prisma.menuItem.count({
      where: { categoryId, archivedAt: null },
    });
    if (live > 0) {
      throw AppException.conflict(
        ErrorCode.MENU_CATEGORY_NOT_EMPTY,
        `This category still has ${live} item${live === 1 ? '' : 's'}. Move or archive them first.`,
        [
          {
            field: 'categoryId',
            message: 'Category not empty',
            itemCount: live,
          },
        ],
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.menuItem.updateMany({
        where: { categoryId },
        data: { categoryId: null },
      });
      await tx.menuCategory.delete({ where: { id: categoryId } });
      await this.audit.change(tx, {
        model: 'MenuCategory',
        before: category,
        after: null,
      });
    });
  }

  async reorderCategories(restaurantId: string, ids: string[]): Promise<void> {
    const existing = await this.prisma.menuCategory.findMany({
      where: { restaurantId },
      select: { id: true },
    });
    this.assertSameSet(
      existing.map((c) => c.id),
      ids,
      'categories',
    );
    await this.prisma.$transaction(
      ids.map((id, index) =>
        this.prisma.menuCategory.update({
          where: { id },
          data: { sortOrder: index },
        }),
      ),
    );
  }

  async reorderItems(
    restaurantId: string,
    categoryId: string,
    ids: string[],
  ): Promise<void> {
    await this.findCategory(restaurantId, categoryId);
    const existing = await this.prisma.menuItem.findMany({
      where: { restaurantId, categoryId, archivedAt: null },
      select: { id: true },
    });
    this.assertSameSet(
      existing.map((i) => i.id),
      ids,
      'items',
    );
    await this.prisma.$transaction(
      ids.map((id, index) =>
        this.prisma.menuItem.update({
          where: { id },
          data: { sortOrder: index },
        }),
      ),
    );
  }

  // --- Admin: items -----------------------------------------------------------------

  async createItem(
    restaurantId: string,
    dto: CreateMenuItemDto,
  ): Promise<AdminMenuItem> {
    const categoryId = dto.categoryId ?? null;
    if (categoryId) await this.findCategory(restaurantId, categoryId);
    if (dto.photoKey)
      await this.storage.assertUploaded(
        restaurantId,
        'menu-item',
        dto.photoKey,
      );

    const item = await this.prisma
      .$transaction(async (tx) => {
        const created = await tx.menuItem.create({
          data: {
            restaurantId,
            categoryId,
            name: dto.name,
            price: new Prisma.Decimal(dto.price),
            description: dto.description || null,
            photoKey: dto.photoKey ?? null,
            isVegetarian: dto.isVegetarian ?? false,
            allergens: dto.allergens ?? [],
            isAvailable: dto.isAvailable ?? true,
            unavailableReason: dto.isAvailable === false ? 'MANUAL' : null,
            sortOrder: await this.nextItemSortOrder(restaurantId, categoryId),
            ...productFields(dto),
          },
        });
        await this.audit.change(tx, {
          model: 'MenuItem',
          before: null,
          after: created,
        });
        return created;
      })
      .catch(barcodeTaken(dto.barcode));
    this.announce(item);
    return this.toAdminItem(item);
  }

  async updateItem(
    restaurantId: string,
    itemId: string,
    dto: UpdateMenuItemDto,
  ): Promise<AdminMenuItem> {
    const current = await this.findItem(restaurantId, itemId);

    const data: Prisma.MenuItemUncheckedUpdateInput = {
      name: dto.name,
      price:
        dto.price !== undefined ? new Prisma.Decimal(dto.price) : undefined,
      isVegetarian: dto.isVegetarian,
      allergens: dto.allergens,
      isAvailable: dto.isAvailable,
      // A person decided: the system never switches a MANUAL "off" back on.
      ...(dto.isAvailable !== undefined
        ? { unavailableReason: dto.isAvailable ? null : 'MANUAL' }
        : {}),
      ...productFields(dto),
    };
    if (dto.description !== undefined)
      data.description = dto.description || null;

    if (dto.categoryId !== undefined && dto.categoryId !== current.categoryId) {
      if (dto.categoryId) await this.findCategory(restaurantId, dto.categoryId);
      data.categoryId = dto.categoryId;
      // Joins the end of its new category.
      data.sortOrder = await this.nextItemSortOrder(
        restaurantId,
        dto.categoryId,
      );
    }

    const photoChanged =
      dto.photoKey !== undefined && dto.photoKey !== current.photoKey;
    if (photoChanged) {
      if (dto.photoKey)
        await this.storage.assertUploaded(
          restaurantId,
          'menu-item',
          dto.photoKey,
        );
      data.photoKey = dto.photoKey;
    }

    const item = await this.prisma
      .$transaction(async (tx) => {
        const updated = await tx.menuItem.update({
          where: { id: itemId },
          data,
        });
        // "Nimal changed the price of Fried Rice from 850 to 950" — same tx.
        await this.audit.change(tx, {
          model: 'MenuItem',
          before: current,
          after: updated,
        });
        return updated;
      })
      .catch(barcodeTaken(dto.barcode));
    // Clean up only after the new key is safely saved.
    if (photoChanged) await this.storage.deleteQuietly(current.photoKey);
    this.announce(item);
    return this.toAdminItem(item);
  }

  // The instant out-of-stock switch. Broadcast so open guest menus drop (or
  // regain) the item without a refresh.
  async setAvailability(
    restaurantId: string,
    itemId: string,
    isAvailable: boolean,
  ): Promise<AdminMenuItem> {
    const before = await this.findItem(restaurantId, itemId);
    const item = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.menuItem.update({
        where: { id: itemId },
        data: { isAvailable, unavailableReason: isAvailable ? null : 'MANUAL' },
      });
      await this.audit.change(tx, {
        model: 'MenuItem',
        before,
        after: updated,
        vars: { to: isAvailable ? 'available' : 'sold out' },
      });
      return updated;
    });
    this.announce(item);
    return this.toAdminItem(item);
  }

  // Soft delete: past orders reference the item (FK Restrict) and reports
  // need its name. It disappears from every menu immediately.
  async archiveItem(restaurantId: string, itemId: string): Promise<void> {
    const before = await this.findItem(restaurantId, itemId);
    const item = await this.prisma.$transaction(async (tx) => {
      const archived = await tx.menuItem.update({
        where: { id: itemId },
        data: { archivedAt: new Date() },
      });
      await this.audit.change(tx, {
        model: 'MenuItem',
        before,
        after: archived,
        action: 'menu.item.deleted',
      });
      return archived;
    });
    this.announce(item);
  }

  async restoreItem(
    restaurantId: string,
    itemId: string,
  ): Promise<AdminMenuItem> {
    const current = await this.findItem(restaurantId, itemId, true);
    const sortOrder = await this.nextItemSortOrder(
      restaurantId,
      current.categoryId,
    );
    const item = await this.prisma.$transaction(async (tx) => {
      const restored = await tx.menuItem.update({
        where: { id: itemId },
        data: { archivedAt: null, sortOrder },
      });
      await this.audit.change(tx, {
        model: 'MenuItem',
        before: current,
        after: restored,
        action: 'menu.item.restored',
      });
      return restored;
    });
    this.announce(item);
    return this.toAdminItem(item);
  }

  // --- Public menu ------------------------------------------------------------------

  // `ref` is the restaurant's id (guest menu) or slug (marketplace links).
  async getPublicMenu(ref: string): Promise<PublicMenu> {
    const restaurant = await this.prisma.restaurant.findFirst({
      where: { OR: [{ id: ref }, { slug: ref }] },
      select: {
        id: true,
        slug: true,
        name: true,
        logoKey: true,
        currency: true,
        isActive: true,
        soldOutDisplay: true,
        lowPortionsThreshold: true,
      },
    });
    if (!restaurant) {
      throw AppException.notFound(
        ErrorCode.RESTAURANT_NOT_FOUND,
        'Restaurant not found.',
      );
    }
    if (!restaurant.isActive) {
      throw AppException.forbidden(
        ErrorCode.RESTAURANT_INACTIVE,
        'This restaurant is not taking orders right now.',
      );
    }
    // Suspended subscription: the same neutral answer diners get on a scan.
    await this.billingAccess.assertGuestAccess(restaurant.id);

    // Available dishes, plus (setting) dishes inventory auto-86'd, greyed out.
    const visible: Prisma.MenuItemWhereInput = {
      archivedAt: null,
      OR: [
        { isAvailable: true },
        ...(restaurant.soldOutDisplay === 'SHOW'
          ? [{ unavailableReason: 'AUTO_OUT_OF_STOCK' as const }]
          : []),
      ],
    };
    const [categories, uncategorized] = await Promise.all([
      this.prisma.menuCategory.findMany({
        where: { restaurantId: restaurant.id, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { menuItems: { where: visible, orderBy: itemOrder } },
      }),
      this.prisma.menuItem.findMany({
        where: { restaurantId: restaurant.id, categoryId: null, ...visible },
        orderBy: itemOrder,
      }),
    ]);

    // One aggregate for the whole menu, not one query per dish.
    const itemIds = [
      ...categories.flatMap((c) => c.menuItems.map((i) => i.id)),
      ...uncategorized.map((i) => i.id),
    ];
    const ratings = itemIds.length
      ? await this.prisma.dishRating.groupBy({
          by: ['menuItemId'],
          where: { menuItemId: { in: itemIds } },
          _avg: { rating: true },
          _count: { _all: true },
        })
      : [];
    const ratingOf = new Map<string, MenuItemRating>(
      ratings
        .filter((r) => r._count._all >= RATING_MIN_COUNT)
        .map((r) => [
          r.menuItemId,
          {
            average: Math.round((r._avg.rating ?? 0) * 10) / 10,
            count: r._count._all,
          },
        ]),
    );

    const available = await this.availability.forDishes(
      this.prisma,
      restaurant.id,
      [...categories.flatMap((c) => c.menuItems), ...uncategorized],
    );

    const grouped: PublicMenuCategory[] = categories
      .filter((c) => c.menuItems.length > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        items: c.menuItems.map((i) =>
          this.toPublicItem(i, ratingOf, available, restaurant),
        ),
      }));
    if (uncategorized.length) {
      grouped.push({
        id: null,
        name: 'More',
        items: uncategorized.map((i) =>
          this.toPublicItem(i, ratingOf, available, restaurant),
        ),
      });
    }

    return {
      restaurant: {
        id: restaurant.id,
        slug: restaurant.slug,
        name: restaurant.name,
        logoUrl: this.storage.publicUrl(restaurant.logoKey),
        currency: restaurant.currency,
      },
      categories: grouped,
    };
  }

  // --- Helpers ------------------------------------------------------------------------

  // Full public state (visible / sold out / "Only N left") — the same rules
  // the public menu uses (InventoryMenuSyncService.publicDishState).
  private announce(item: MenuItem) {
    void this.menuSync.announceDishes(item.restaurantId, [item.id]).catch(() =>
      this.events.emitMenuItemUpdated({
        restaurantId: item.restaurantId,
        menuItemId: item.id,
        isAvailable: item.isAvailable,
        visible: item.isAvailable && !item.archivedAt,
      }),
    );
  }

  private async findCategory(
    restaurantId: string,
    id: string,
  ): Promise<MenuCategory> {
    const category = await this.prisma.menuCategory.findFirst({
      where: { id, restaurantId },
    });
    if (!category) {
      throw AppException.notFound(
        ErrorCode.MENU_CATEGORY_NOT_FOUND,
        'Category not found.',
      );
    }
    return category;
  }

  private async findItem(
    restaurantId: string,
    id: string,
    includeArchived = false,
  ) {
    const item = await this.prisma.menuItem.findFirst({
      where: {
        id,
        restaurantId,
        ...(includeArchived ? {} : { archivedAt: null }),
      },
    });
    if (!item) {
      throw AppException.notFound(
        ErrorCode.MENU_ITEM_NOT_FOUND,
        'Menu item not found.',
      );
    }
    return item;
  }

  private async assertCategoryNameFree(
    restaurantId: string,
    name: string,
    exceptId?: string,
  ) {
    const clash = await this.prisma.menuCategory.findFirst({
      where: {
        restaurantId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw AppException.conflict(
        ErrorCode.RESOURCE_CONFLICT,
        `A category called "${name}" already exists.`,
        [{ field: 'name', message: 'Already exists' }],
      );
    }
  }

  // A reorder must name exactly the current set — no missing, extra or
  // foreign ids — or two admins editing at once could corrupt the order.
  private assertSameSet(existing: string[], requested: string[], what: string) {
    const current = new Set(existing);
    const same =
      requested.length === current.size &&
      requested.every((id) => current.has(id));
    if (!same) {
      throw AppException.unprocessable(
        ErrorCode.MENU_REORDER_MISMATCH,
        `The ${what} changed while you were reordering. Refresh and try again.`,
      );
    }
  }

  private async nextItemSortOrder(
    restaurantId: string,
    categoryId: string | null,
  ) {
    const last = await this.prisma.menuItem.aggregate({
      where: { restaurantId, categoryId, archivedAt: null },
      _max: { sortOrder: true },
    });
    return (last._max.sortOrder ?? -1) + 1;
  }

  private toAdminCategory(
    category: MenuCategory,
    items: MenuItem[],
  ): AdminMenuCategory {
    return {
      id: category.id,
      name: category.name,
      sortOrder: category.sortOrder,
      isActive: category.isActive,
      items: items.map((i) => this.toAdminItem(i)),
    };
  }

  private toAdminItem(item: MenuItem): AdminMenuItem {
    return {
      id: item.id,
      categoryId: item.categoryId,
      name: item.name,
      description: item.description,
      price: item.price.toFixed(2),
      photoKey: item.photoKey,
      photoUrl: this.storage.publicUrl(item.photoKey),
      isVegetarian: item.isVegetarian,
      allergens: item.allergens,
      isAvailable: item.isAvailable,
      sortOrder: item.sortOrder,
      archivedAt: item.archivedAt?.toISOString() ?? null,
      updatedAt: item.updatedAt.toISOString(),
      trackingMode: item.trackingMode as MenuTrackingMode,
      portionsRemaining: item.portionsRemaining,
      unavailableReason:
        (item.unavailableReason as UnavailableReason | null) ?? null,
      barcode: item.barcode,
      sku: item.sku,
      taxClass: item.taxClass as TaxClass,
      isRetailProduct: item.isRetailProduct,
      quickKey: item.quickKey,
      openPrice: item.openPrice,
    };
  }

  private toPublicItem(
    item: MenuItem,
    ratings: Map<string, MenuItemRating>,
    available: Map<string, number>,
    settings: MenuDisplaySettings,
  ): PublicMenuItem {
    const state = publicDishState(item, available.get(item.id), settings);
    return {
      soldOut: state.soldOut,
      portionsLeft: state.portionsLeft,
      id: item.id,
      name: item.name,
      description: item.description,
      price: item.price.toFixed(2),
      photoUrl: this.storage.publicUrl(item.photoKey),
      isVegetarian: item.isVegetarian,
      allergens: item.allergens,
      rating: ratings.get(item.id) ?? null,
    };
  }
}
