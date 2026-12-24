import { Prisma, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import {
  defaultSeverity,
  summarize,
  SummaryVars,
} from '../src/modules/audit/lib/summaries';
import { ulid } from '../src/modules/audit/lib/ulid';

const prisma = new PrismaClient();

// Idempotent: upserts by unique keys (slug, email), safe to re-run.
async function main() {
  // Demo Bistro is a paying Pro customer, so local dev never hits the
  // trial lock (Module 9). Re-running the seed puts it back to ACTIVE.
  const demoBilling = {
    subscriptionPlanId: 'plan_pro',
    billingStatus: 'ACTIVE' as const,
    billingInterval: 'MONTHLY' as const,
    trialEndsAt: null,
    graceEndsAt: null,
    currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
  };
  const restaurant = await prisma.restaurant.upsert({
    where: { slug: 'demo-bistro' },
    update: demoBilling,
    create: {
      ...demoBilling,
      name: 'Demo Bistro',
      slug: 'demo-bistro',
      cuisineTags: ['italian', 'cafe'],
      addressLine1: '1 Market Street',
      city: 'Bengaluru',
      country: 'IN',
    },
  });

  const ownerPasswordHash = await bcrypt.hash('password123', 12);
  await prisma.user.upsert({
    where: { email: 'owner@demo-bistro.test' },
    update: {},
    create: {
      restaurantId: restaurant.id,
      role: 'RESTAURANT_ADMIN',
      isOwner: true,
      email: 'owner@demo-bistro.test',
      passwordHash: ownerPasswordHash,
      firstName: 'Dana',
      lastName: 'Owner',
    },
  });

  // Platform super admin (local dev only): /super-admin/restaurants.
  await prisma.user.upsert({
    where: { email: 'admin@snapdine.test' },
    update: {},
    create: {
      role: 'SUPER_ADMIN',
      email: 'admin@snapdine.test',
      passwordHash: ownerPasswordHash,
      firstName: 'Sam',
      lastName: 'Platform',
    },
  });

  const table = await prisma.restaurantTable.upsert({
    where: { id: 'seed-table-1' },
    update: {},
    create: {
      id: 'seed-table-1',
      restaurantId: restaurant.id,
      label: 'Table 1',
      capacity: 4,
    },
  });

  const category = await prisma.menuCategory.upsert({
    where: { id: 'seed-category-mains' },
    update: {},
    create: {
      id: 'seed-category-mains',
      restaurantId: restaurant.id,
      name: 'Mains',
      sortOrder: 0,
    },
  });

  await prisma.menuItem.upsert({
    where: { id: 'seed-menu-item-margherita' },
    update: {},
    create: {
      id: 'seed-menu-item-margherita',
      restaurantId: restaurant.id,
      categoryId: category.id,
      name: 'Margherita Pizza',
      price: 249.0,
      description: 'Classic tomato, mozzarella, basil.',
      isVegetarian: true,
      allergens: ['gluten', 'dairy'],
    },
  });

  await seedInventory(restaurant.id, category.id);
  await seedPos(restaurant.id, demoBilling, ownerPasswordHash);
  await seedAudit(restaurant.id);

  console.log('Seeded:', {
    restaurant: restaurant.slug,
    table: table.label,
    ownerEmail: 'owner@demo-bistro.test (password: password123)',
    superAdmin: 'admin@snapdine.test (password: password123)',
    pos: {
      retail: 'owner@corner-mart.test / cashier@corner-mart.test',
      takeaway: 'owner@bean-there.test / cashier@bean-there.test',
      bistroCashier: 'cashier@demo-bistro.test',
      managerPin: '2468 (every seeded owner)',
    },
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

// --- Module 10: sample inventory --------------------------------------------------
// Created once (fixed ids); re-running the seed never resets real counts.
// Opening stock is booked as an ADJUSTMENT movement — stock never appears
// without a ledger row.
async function seedInventory(restaurantId: string, categoryId: string) {
  const supplier = await prisma.supplier.upsert({
    where: { id: 'seed-supplier-fresh-farms' },
    update: {},
    create: {
      id: 'seed-supplier-fresh-farms',
      restaurantId,
      name: 'Fresh Farms Wholesale',
      phone: '+91 98450 00000',
      email: 'orders@freshfarms.test',
    },
  });

  const items = [
    {
      id: 'seed-inv-rice',
      name: 'Basmati rice',
      type: 'INGREDIENT',
      unit: 'KG',
      qty: 25,
      reorder: 8,
      critical: 3,
      to: 30,
      cost: 95,
      category: 'Dry goods',
    },
    {
      id: 'seed-inv-chicken',
      name: 'Chicken (boneless)',
      type: 'INGREDIENT',
      unit: 'KG',
      qty: 8,
      reorder: 4,
      critical: 2,
      to: 12,
      cost: 240,
      category: 'Meat',
    },
    {
      id: 'seed-inv-oil',
      name: 'Sunflower oil',
      type: 'INGREDIENT',
      unit: 'L',
      qty: 5,
      reorder: 2,
      critical: 1,
      to: 10,
      cost: 150,
      category: 'Dry goods',
    },
    {
      id: 'seed-inv-plates',
      name: 'Paper plates',
      type: 'SUPPLY',
      unit: 'PCS',
      qty: 120,
      reorder: 40,
      critical: 15,
      to: 150,
      cost: 4,
      category: 'Packaging',
    },
    {
      id: 'seed-inv-boxes',
      name: 'Takeaway boxes',
      type: 'SUPPLY',
      unit: 'PCS',
      qty: 40,
      reorder: 50,
      critical: 20,
      to: 200,
      cost: 9,
      category: 'Packaging',
    },
  ] as const;
  const level = (q: number, r: number, c: number) =>
    q <= 0 ? 'OUT' : q <= c ? 'CRITICAL' : q <= r ? 'LOW' : 'IN_STOCK';

  for (const i of items) {
    const exists = await prisma.inventoryItem.findUnique({
      where: { id: i.id },
    });
    if (exists) continue;
    await prisma.$transaction([
      prisma.inventoryItem.create({
        data: {
          id: i.id,
          restaurantId,
          name: i.name,
          type: i.type,
          unit: i.unit,
          category: i.category,
          currentQty: i.qty,
          reorderLevel: i.reorder,
          criticalLevel: i.critical,
          reorderToQty: i.to,
          costPerUnit: i.cost,
          level: level(i.qty, i.reorder, i.critical),
          supplierId: supplier.id,
        },
      }),
      prisma.stockMovement.create({
        data: {
          restaurantId,
          inventoryItemId: i.id,
          type: 'ADJUSTMENT',
          qtyDelta: i.qty,
          qtyAfter: i.qty,
          unitCost: i.cost,
          reason: 'Opening stock',
        },
      }),
    ]);
  }

  const dishes = [
    {
      id: 'seed-menu-item-fried-rice',
      name: 'Chicken Fried Rice',
      price: 280,
      description: 'Wok-tossed basmati with chicken, egg and spring onion.',
      lines: [
        ['seed-inv-rice', 0.2],
        ['seed-inv-chicken', 0.15],
        ['seed-inv-oil', 0.02],
        ['seed-inv-plates', 1],
      ],
    },
    {
      id: 'seed-menu-item-biryani',
      name: 'Chicken Biryani',
      price: 340,
      description: 'Slow-cooked dum biryani with raita.',
      lines: [
        ['seed-inv-rice', 0.25],
        ['seed-inv-chicken', 0.2],
        ['seed-inv-oil', 0.03],
        ['seed-inv-plates', 1],
      ],
    },
  ] as const;
  for (const d of dishes) {
    const exists = await prisma.menuItem.findUnique({ where: { id: d.id } });
    if (exists) continue;
    await prisma.menuItem.create({
      data: {
        id: d.id,
        restaurantId,
        categoryId,
        name: d.name,
        price: d.price,
        description: d.description,
        trackingMode: 'RECIPE',
        recipeLines: {
          create: d.lines.map(([inventoryItemId, qtyPerPortion]) => ({
            restaurantId,
            inventoryItemId,
            qtyPerPortion,
          })),
        },
      },
    });
  }

  // A dish counted in plates made today.
  if (
    !(await prisma.menuItem.findUnique({
      where: { id: 'seed-menu-item-tiramisu' },
    }))
  ) {
    await prisma.$transaction([
      prisma.menuItem.create({
        data: {
          id: 'seed-menu-item-tiramisu',
          restaurantId,
          categoryId,
          name: 'Tiramisu',
          price: 220,
          description: 'Made fresh every morning — limited portions.',
          isVegetarian: true,
          allergens: ['dairy', 'egg', 'gluten'],
          trackingMode: 'PORTIONS',
          portionsRemaining: 12,
        },
      }),
      prisma.stockMovement.create({
        data: {
          restaurantId,
          menuItemId: 'seed-menu-item-tiramisu',
          type: 'ADJUSTMENT',
          qtyDelta: 12,
          qtyAfter: 12,
          reason: 'Portions set',
        },
      }),
    ]);
  }
  // Takeaway boxes start below their reorder level: one open LOW alert.
  await prisma.stockAlert.createMany({
    data: [{ restaurantId, inventoryItemId: 'seed-inv-boxes', level: 'LOW' }],
    skipDuplicates: true,
  });
}

// --- Module 11: POS & counter sales ------------------------------------------------
// A retail shop (no tables, no kitchen), a takeaway café (kitchen + pickup
// tokens, no tables) and a register for Demo Bistro. Owners' approval PIN is
// 2468; every password is password123.

/** A valid EAN-13 (12 digits + check digit) — what a real scanner reads. */
function ean13(body12: string): string {
  const sum = body12
    .split('')
    .reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return body12 + String((10 - (sum % 10)) % 10);
}

async function seedPos(
  bistroId: string,
  billing: Record<string, unknown>,
  passwordHash: string,
) {
  const pinHash = await bcrypt.hash('2468', 10);

  // Demo Bistro: one register and a cashier; the owner can approve.
  await prisma.register.upsert({
    where: { restaurantId_code: { restaurantId: bistroId, code: 'R1' } },
    update: {},
    create: { restaurantId: bistroId, name: 'Front counter', code: 'R1' },
  });
  await upsertStaff(
    bistroId,
    'cashier@demo-bistro.test',
    'CASHIER',
    passwordHash,
    'Casey',
    'Cashier',
  );
  await prisma.user.updateMany({
    where: { email: 'owner@demo-bistro.test', pinHash: null },
    data: { pinHash },
  });

  // Corner Mart: barcodes, prices include GST, nothing goes to a kitchen.
  const mart = await prisma.restaurant.upsert({
    where: { slug: 'corner-mart' },
    update: billing,
    create: {
      ...billing,
      name: 'Corner Mart',
      slug: 'corner-mart',
      description: 'Your neighbourhood convenience store.',
      cuisineTags: ['grocery', 'snacks'],
      addressLine1: '12 Residency Road',
      city: 'Bengaluru',
      country: 'IN',
      businessType: 'RETAIL',
      tablesEnabled: false,
      kitchenEnabled: false,
      qrOrderingEnabled: false,
      hasWaiterService: false,
      tippingEnabled: false,
      taxInclusive: true,
      taxRatePercent: 5,
      maxCashierDiscountPct: 10,
      receiptHeader: 'GSTIN 29ABCDE1234F1Z5',
      receiptFooter: 'Thank you! Exchanges within 7 days with this receipt.',
    },
  });
  await upsertStaff(
    mart.id,
    'owner@corner-mart.test',
    'RESTAURANT_ADMIN',
    passwordHash,
    'Meera',
    'Owner',
    { isOwner: true, pinHash },
  );
  await upsertStaff(
    mart.id,
    'cashier@corner-mart.test',
    'CASHIER',
    passwordHash,
    'Ravi',
    'Cashier',
  );
  await prisma.register.upsert({
    where: { restaurantId_code: { restaurantId: mart.id, code: 'R1' } },
    update: {},
    create: { restaurantId: mart.id, name: 'Till 1', code: 'R1' },
  });
  const shelves = [
    { id: 'seed-mart-cat-drinks', name: 'Drinks' },
    { id: 'seed-mart-cat-snacks', name: 'Snacks' },
    { id: 'seed-mart-cat-daily', name: 'Daily needs' },
  ];
  for (const [sortOrder, c] of shelves.entries()) {
    await prisma.menuCategory.upsert({
      where: { id: c.id },
      update: {},
      create: { ...c, restaurantId: mart.id, sortOrder },
    });
  }
  const products: Array<{
    id: string;
    name: string;
    price: number;
    cat: string;
    body: string;
    quickKey?: boolean;
    portions?: number;
    exempt?: boolean;
    openPrice?: boolean;
  }> = [
    {
      id: 'water-1l',
      name: 'Mineral water 1 L',
      price: 20,
      cat: 'drinks',
      body: '890100000001',
      quickKey: true,
      portions: 48,
    },
    {
      id: 'cola-500',
      name: 'Cola 500 ml',
      price: 40,
      cat: 'drinks',
      body: '890100000002',
      quickKey: true,
      portions: 24,
    },
    {
      id: 'juice-1l',
      name: 'Mango juice 1 L',
      price: 110,
      cat: 'drinks',
      body: '890100000003',
    },
    {
      id: 'chips-salted',
      name: 'Potato chips, salted',
      price: 20,
      cat: 'snacks',
      body: '890100000004',
      quickKey: true,
    },
    {
      id: 'biscuits',
      name: 'Butter biscuits',
      price: 30,
      cat: 'snacks',
      body: '890100000005',
    },
    {
      id: 'chocolate',
      name: 'Milk chocolate bar',
      price: 50,
      cat: 'snacks',
      body: '890100000006',
      portions: 3,
    },
    {
      id: 'bread',
      name: 'Whole wheat bread',
      price: 45,
      cat: 'daily',
      body: '890100000007',
      exempt: true,
    },
    {
      id: 'milk-500',
      name: 'Toned milk 500 ml',
      price: 28,
      cat: 'daily',
      body: '890100000008',
      quickKey: true,
      exempt: true,
    },
    {
      id: 'eggs-6',
      name: 'Eggs, pack of 6',
      price: 48,
      cat: 'daily',
      body: '890100000009',
      exempt: true,
    },
    {
      id: 'bananas',
      name: 'Bananas (loose)',
      price: 60,
      cat: 'daily',
      body: '890100000010',
      openPrice: true,
    },
  ];
  for (const [sortOrder, p] of products.entries()) {
    const id = `seed-mart-${p.id}`;
    const exists = await prisma.menuItem.findUnique({
      where: { id },
      select: { id: true },
    });
    if (exists) continue;
    await prisma.menuItem.create({
      data: {
        id,
        restaurantId: mart.id,
        categoryId: `seed-mart-cat-${p.cat}`,
        name: p.name,
        price: p.price,
        sortOrder,
        barcode: ean13(p.body),
        sku: p.id.toUpperCase(),
        isRetailProduct: true,
        isVegetarian: true,
        quickKey: p.quickKey ?? false,
        openPrice: p.openPrice ?? false,
        taxClass: p.exempt ? 'EXEMPT' : 'STANDARD',
        ...(p.portions !== undefined
          ? { trackingMode: 'PORTIONS', portionsRemaining: p.portions }
          : {}),
      },
    });
    if (p.portions !== undefined) {
      await prisma.stockMovement.create({
        data: {
          restaurantId: mart.id,
          menuItemId: id,
          type: 'ADJUSTMENT',
          qtyDelta: p.portions,
          qtyAfter: p.portions,
          reason: 'Opening stock',
        },
      });
    }
  }

  // Bean There Café: order at the counter, the kitchen makes it, collect by token.
  const cafe = await prisma.restaurant.upsert({
    where: { slug: 'bean-there' },
    update: billing,
    create: {
      ...billing,
      name: 'Bean There Café',
      slug: 'bean-there',
      description: 'Coffee, sandwiches and cakes to go.',
      cuisineTags: ['cafe', 'coffee'],
      addressLine1: '4 Church Street',
      city: 'Bengaluru',
      country: 'IN',
      businessType: 'TAKEAWAY',
      tablesEnabled: false,
      kitchenEnabled: true,
      qrOrderingEnabled: true,
      hasWaiterService: false,
      taxRatePercent: 5,
      displayToken: 'bean-there-board-demo',
      receiptFooter: 'Show your token number at the pickup counter.',
    },
  });
  await upsertStaff(
    cafe.id,
    'owner@bean-there.test',
    'RESTAURANT_ADMIN',
    passwordHash,
    'Arjun',
    'Owner',
    { isOwner: true, pinHash },
  );
  await upsertStaff(
    cafe.id,
    'cashier@bean-there.test',
    'CASHIER',
    passwordHash,
    'Neha',
    'Cashier',
  );
  await upsertStaff(
    cafe.id,
    'kitchen@bean-there.test',
    'KITCHEN',
    passwordHash,
    'Kiran',
    'Barista',
  );
  await prisma.register.upsert({
    where: { restaurantId_code: { restaurantId: cafe.id, code: 'R1' } },
    update: {},
    create: { restaurantId: cafe.id, name: 'Counter', code: 'R1' },
  });
  await prisma.menuCategory.upsert({
    where: { id: 'seed-cafe-cat-coffee' },
    update: {},
    create: {
      id: 'seed-cafe-cat-coffee',
      restaurantId: cafe.id,
      name: 'Coffee',
      sortOrder: 0,
    },
  });
  await prisma.menuCategory.upsert({
    where: { id: 'seed-cafe-cat-food' },
    update: {},
    create: {
      id: 'seed-cafe-cat-food',
      restaurantId: cafe.id,
      name: 'Food',
      sortOrder: 1,
    },
  });
  const cafeItems = [
    {
      id: 'cappuccino',
      name: 'Cappuccino',
      price: 160,
      cat: 'coffee',
      quickKey: true,
    },
    {
      id: 'latte',
      name: 'Café latte',
      price: 180,
      cat: 'coffee',
      quickKey: true,
    },
    { id: 'cold-brew', name: 'Cold brew', price: 200, cat: 'coffee' },
    { id: 'croissant', name: 'Butter croissant', price: 120, cat: 'food' },
    { id: 'sandwich', name: 'Grilled veg sandwich', price: 220, cat: 'food' },
    {
      id: 'cookie',
      name: 'Choc-chip cookie (packed)',
      price: 80,
      cat: 'food',
      retail: true,
      barcode: '890200000001',
    },
  ];
  for (const [sortOrder, p] of cafeItems.entries()) {
    const id = `seed-cafe-${p.id}`;
    await prisma.menuItem.upsert({
      where: { id },
      update: {},
      create: {
        id,
        restaurantId: cafe.id,
        categoryId: `seed-cafe-cat-${p.cat}`,
        name: p.name,
        price: p.price,
        sortOrder,
        isVegetarian: true,
        quickKey: p.quickKey ?? false,
        isRetailProduct: p.retail ?? false,
        barcode: p.barcode ? ean13(p.barcode) : null,
      },
    });
  }
}

async function upsertStaff(
  restaurantId: string,
  email: string,
  role: 'RESTAURANT_ADMIN' | 'CASHIER' | 'KITCHEN' | 'WAITER',
  passwordHash: string,
  firstName: string,
  lastName: string,
  extra: { isOwner?: boolean; pinHash?: string } = {},
) {
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      restaurantId,
      role,
      email,
      passwordHash,
      firstName,
      lastName,
      ...extra,
    },
  });
}

// --- Module 12: sample activity --------------------------------------------------
// About 60 entries over the last 10 days so /admin/audit-log and the "Needs
// attention" card have something to show. Audit rows can't be changed or
// deleted, so this runs once per database (marked with metadata.seeded).
async function seedAudit(restaurantId: string) {
  const already = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM audit_log
    WHERE "restaurantId" = ${restaurantId} AND metadata->>'seeded' = 'true'`;
  if (already[0]!.n > 0) return;

  const [owner, cashier] = await Promise.all(
    ['owner@demo-bistro.test', 'cashier@demo-bistro.test'].map((email) =>
      prisma.user.findUniqueOrThrow({ where: { email } }),
    ),
  );
  type Actor = {
    type: 'USER' | 'SYSTEM' | 'WEBHOOK' | 'CUSTOMER';
    id: string | null;
    name: string | null;
    role: string | null;
  };
  const dana: Actor = {
    type: 'USER',
    id: owner.id,
    name: 'Dana Owner',
    role: 'OWNER',
  };
  const casey: Actor = {
    type: 'USER',
    id: cashier.id,
    name: 'Casey Cashier',
    role: 'CASHIER',
  };
  const system: Actor = {
    type: 'SYSTEM',
    id: null,
    name: 'Stock tracking',
    role: 'SYSTEM',
  };
  const razorpay: Actor = {
    type: 'WEBHOOK',
    id: null,
    name: 'Razorpay',
    role: 'WEBHOOK',
  };
  const guest: Actor = {
    type: 'CUSTOMER',
    id: null,
    name: null,
    role: 'CUSTOMER',
  };

  type Sample = {
    actor: Actor;
    category: string;
    action: string;
    entity?: { type: string; id: string; label: string };
    vars?: SummaryVars;
    changes?: Record<string, { from: unknown; to: unknown }>;
    reason?: string;
    outcome?: 'SUCCESS' | 'DENIED' | 'FAILED';
    severity?: string;
  };
  const rice = {
    type: 'MenuItem',
    id: 'seed-menu-item-fried-rice',
    label: 'Fried Rice',
  };
  const pizza = {
    type: 'MenuItem',
    id: 'seed-menu-item-margherita',
    label: 'Margherita Pizza',
  };
  const tiramisu = {
    type: 'MenuItem',
    id: 'seed-menu-item-tiramisu',
    label: 'Tiramisu',
  };
  const chicken = {
    type: 'InventoryItem',
    id: 'seed-inv-chicken',
    label: 'Chicken',
  };
  const oil = {
    type: 'InventoryItem',
    id: 'seed-inv-oil',
    label: 'Cooking oil',
  };
  const table1 = {
    type: 'RestaurantTable',
    id: 'seed-table-1',
    label: 'Table 1',
  };
  const order = (n: number) => ({
    type: 'Order',
    id: `seed-order-${n}`,
    label: `#SEED${n.toString().padStart(2, '0')}`,
  });
  const sale = (n: number) => ({
    type: 'Order',
    id: `seed-sale-${n}`,
    label: `SD/2026-27/${String(n).padStart(6, '0')}`,
  });

  const samples: Sample[] = [
    { actor: dana, category: 'AUTH', action: 'auth.login' },
    {
      actor: dana,
      category: 'MENU',
      action: 'menu.item.price_changed',
      entity: rice,
      changes: { price: { from: '220', to: '240' } },
      vars: { from: '220', to: '240' },
    },
    {
      actor: dana,
      category: 'MENU',
      action: 'menu.item.created',
      entity: tiramisu,
    },
    {
      actor: dana,
      category: 'SETTINGS',
      action: 'settings.hours.updated',
      entity: { type: 'Restaurant', id: restaurantId, label: 'Demo Bistro' },
    },
    { actor: casey, category: 'AUTH', action: 'auth.login' },
    {
      actor: casey,
      category: 'POS',
      action: 'pos.shift_opened',
      entity: { type: 'Register', id: 'seed-register', label: 'Front counter' },
      vars: { amount: '2000.00' },
    },
    ...Array.from({ length: 12 }, (_, i): Sample => ({
      actor: casey,
      category: 'POS',
      action: 'pos.sale',
      entity: sale(i + 1),
      vars: { amount: (180 + i * 35).toFixed(2) },
    })),
    ...Array.from({ length: 10 }, (_, i): Sample => ({
      actor: guest,
      category: 'ORDERS',
      action: 'orders.order.created',
      entity: order(i + 1),
    })),
    ...Array.from({ length: 8 }, (_, i): Sample => ({
      actor: dana,
      category: 'ORDERS',
      action: 'orders.order.accepted',
      entity: order(i + 1),
    })),
    ...Array.from({ length: 5 }, (_, i): Sample => ({
      actor: razorpay,
      category: 'PAYMENTS',
      action: 'payments.webhook',
      entity: order(i + 1),
      vars: { detail: `a captured payment of ${(320 + i * 40).toFixed(2)}` },
    })),
    {
      actor: dana,
      category: 'ORDERS',
      action: 'orders.order.rejected',
      entity: order(9),
      reason: 'out of stock — Last of the chicken',
    },
    {
      actor: casey,
      category: 'POS',
      action: 'pos.discount',
      entity: sale(4),
      vars: { detail: '15%', by: 'Dana Owner' },
      reason: 'Regular customer',
    },
    {
      actor: casey,
      category: 'POS',
      action: 'pos.void',
      entity: sale(7),
      reason: 'Rang up the wrong item',
    },
    {
      actor: casey,
      category: 'POS',
      action: 'pos.refund',
      entity: sale(3),
      vars: { amount: '240.00' },
      reason: 'Cold food',
    },
    { actor: casey, category: 'POS', action: 'pos.reprint', entity: sale(5) },
    {
      actor: casey,
      category: 'POS',
      action: 'pos.cash_movement',
      entity: { type: 'Register', id: 'seed-register', label: 'Front counter' },
      vars: { detail: 'paid out', amount: '150' },
      reason: 'Milk from the corner shop',
    },
    {
      actor: casey,
      category: 'POS',
      action: 'pos.shift_closed',
      entity: { type: 'Register', id: 'seed-register', label: 'Front counter' },
      vars: { amount: '-20.00' },
      severity: 'WARNING',
    },
    {
      actor: dana,
      category: 'INVENTORY',
      action: 'inventory.received',
      entity: chicken,
      vars: { amount: '5.000 kg' },
    },
    {
      actor: dana,
      category: 'INVENTORY',
      action: 'inventory.waste',
      entity: oil,
      vars: { amount: '0.500 L' },
      reason: 'spilled',
    },
    {
      actor: dana,
      category: 'INVENTORY',
      action: 'inventory.adjusted',
      entity: chicken,
      vars: { from: '4.200 kg', to: '3.800 kg' },
      changes: { currentQty: { from: '4.200', to: '3.800' } },
      reason: 'Weekly count',
    },
    {
      actor: system,
      category: 'INVENTORY',
      action: 'inventory.auto_sold_out',
      entity: tiramisu,
      changes: { isAvailable: { from: true, to: false } },
    },
    {
      actor: system,
      category: 'INVENTORY',
      action: 'inventory.auto_back_on',
      entity: tiramisu,
      changes: { isAvailable: { from: false, to: true } },
    },
    {
      actor: dana,
      category: 'TABLES',
      action: 'tables.qr_regenerated',
      entity: table1,
    },
    {
      actor: dana,
      category: 'TABLES',
      action: 'tables.status_override',
      entity: table1,
      vars: { from: 'ORDERED', to: 'CLEANING' },
      reason: 'Party left before paying',
    },
    {
      actor: dana,
      category: 'MENU',
      action: 'menu.item.availability_changed',
      entity: pizza,
      changes: { isAvailable: { from: true, to: false } },
      vars: { to: 'sold out' },
    },
    {
      actor: dana,
      category: 'STAFF',
      action: 'staff.member.invited',
      entity: {
        type: 'User',
        id: 'seed-invite',
        label: 'new.waiter@example.test',
      },
      vars: { detail: 'a waiter' },
    },
    {
      actor: { ...dana, id: null, name: null },
      category: 'AUTH',
      action: 'auth.login_failed',
      entity: { type: 'User', id: owner.id, label: 'Dana Owner' },
      outcome: 'FAILED',
    },
    {
      actor: { ...dana, id: null, name: null },
      category: 'AUTH',
      action: 'auth.login_failed',
      entity: { type: 'User', id: owner.id, label: 'Dana Owner' },
      outcome: 'FAILED',
    },
    {
      actor: casey,
      category: 'SECURITY',
      action: 'security.pin_rejected',
      outcome: 'DENIED',
      entity: { type: 'User', id: owner.id, label: 'Dana Owner' },
    },
    {
      actor: dana,
      category: 'SETTINGS',
      action: 'settings.tax_changed',
      entity: { type: 'Restaurant', id: restaurantId, label: 'Demo Bistro' },
      changes: { taxRatePercent: { from: '5', to: '5.5' } },
      vars: { from: '5', to: '5.5' },
    },
  ];

  const now = Date.now();
  const span = 10 * 86_400_000;
  const data = samples.map((s, i) => {
    // Spread evenly from 10 days ago to an hour ago, oldest first.
    const occurredAt = new Date(
      now - span + Math.round((i / samples.length) * (span - 3_600_000)),
    );
    return {
      id: ulid(occurredAt.getTime()),
      occurredAt,
      restaurantId,
      actorType: s.actor.type,
      actorId: s.actor.id,
      actorName: s.actor.name,
      actorRole: s.actor.role,
      category: s.category as never,
      action: s.action,
      severity: (s.severity ??
        (s.outcome === 'DENIED'
          ? 'WARNING'
          : defaultSeverity(s.action))) as never,
      outcome: s.outcome ?? 'SUCCESS',
      entityType: s.entity?.type ?? null,
      entityId: s.entity?.id ?? null,
      entityLabel: s.entity?.label ?? null,
      summary: summarize(s.action, {
        actor: s.actor.name ?? (s.actor.type === 'CUSTOMER' ? 'Guest' : null),
        entity: s.entity?.label ?? null,
        reason: s.reason,
        ...s.vars,
      }),
      changes: (s.changes ?? undefined) as Prisma.InputJsonValue | undefined,
      reason: s.reason ?? null,
      metadata: { seeded: true },
      requestId: `seed-${i}`,
    };
  });
  await prisma.auditLog.createMany({ data });
}
