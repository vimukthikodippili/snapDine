import type { BusinessType, TaxClass } from './pos';
// Module 3 (Restaurant Admin Dashboard) contracts shared by API and web.
import { OrderStatus, TableStatus, UserRole } from './enums';
import type { MenuTrackingMode, SoldOutDisplay, UnavailableReason } from './inventory';

// --- Menu ---------------------------------------------------------------------

// Fixed allergen vocabulary (the 14 EU-regulated allergens). A closed list
// keeps filters and icons consistent; free text would fragment ("nuts",
// "tree nut", "Nuts!").
export const ALLERGENS = [
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soy',
  'dairy',
  'tree-nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const MENU_LIMITS = {
  nameMax: 80,
  descriptionMax: 500,
  categoryNameMax: 50,
  priceMax: 1_000_000,
} as const;

export interface AdminMenuItem {
  id: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  /** Decimal as string — never do money math in floats. */
  price: string;
  photoKey: string | null;
  photoUrl: string | null;
  isVegetarian: boolean;
  allergens: string[];
  isAvailable: boolean;
  sortOrder: number;
  archivedAt: string | null;
  updatedAt: string;
  // --- Module 10: inventory -----------------------------------------------
  trackingMode: MenuTrackingMode;
  portionsRemaining: number | null;
  /** Why it's off: a person (MANUAL) or inventory (AUTO_OUT_OF_STOCK). */
  unavailableReason: UnavailableReason | null;
  // --- Module 11: selling at the register -----------------------------------
  barcode: string | null;
  sku: string | null;
  taxClass: TaxClass;
  isRetailProduct: boolean;
  quickKey: boolean;
  openPrice: boolean;
}

export interface AdminMenuCategory {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  items: AdminMenuItem[];
}

export interface AdminMenu {
  categories: AdminMenuCategory[];
  /** Items without a category. */
  uncategorized: AdminMenuItem[];
}

// --- Restaurant profile / settings ---------------------------------------------

export interface OpeningHoursDay {
  dayOfWeek: number; // 0 = Sunday
  opensAt: string; // "HH:mm"
  closesAt: string; // "HH:mm" | "24:00"
  isClosed: boolean;
}

export const SUPPORTED_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'LKR', 'AUD'] as const;

export interface RestaurantSettings {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoKey: string | null;
  logoUrl: string | null;
  cuisineTags: string[];
  phone: string | null;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string | null;
  postalCode: string | null;
  country: string;
  timezone: string;
  currency: string;
  taxRatePercent: string;
  serviceChargePercent: string;
  tippingEnabled: boolean;
  hasWaiterService: boolean;
  openingHours: OpeningHoursDay[];
  // --- Module 7: marketplace ---------------------------------------------
  coverKey: string | null;
  coverUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  marketplaceListed: boolean;
  /** What still stops the restaurant from appearing publicly. */
  marketplaceReadiness: { hasMenu: boolean; hasLocation: boolean; hasCover: boolean; hasHours: boolean };
  // --- Module 10: inventory on the guest menu ------------------------------
  soldOutDisplay: SoldOutDisplay;
  /** Show "Only N left" at or below this many portions (0 = never). */
  lowPortionsThreshold: number;
  // --- Module 11: what this business uses (hides screens it doesn't) -------
  businessType: BusinessType;
  tablesEnabled: boolean;
  kitchenEnabled: boolean;
  qrOrderingEnabled: boolean;
}

// --- Uploads --------------------------------------------------------------------

export type UploadPurpose = 'menu-item' | 'logo' | 'cover';
export const UPLOAD_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export interface UploadTicket {
  /** Browser does a multipart POST of `fields` + the file (as `file`) here. */
  url: string;
  fields: Record<string, string>;
  key: string;
  publicUrl: string;
  maxBytes: number;
  expiresAt: string;
}

// --- Staff ------------------------------------------------------------------------

export interface StaffMember {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: UserRole;
  isOwner: boolean;
  isActive: boolean;
  assignedTableCount: number;
  /** ISO start of the open shift (Module 5), null when off shift. */
  onShiftSince: string | null;
  createdAt: string;
}

export interface PendingInvite {
  id: string;
  email: string;
  role: UserRole;
  firstName: string | null;
  invitedBy: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface StaffOverview {
  members: StaffMember[];
  invites: PendingInvite[];
}

export interface InviteCreatedResponse {
  invite: PendingInvite;
  emailSent: boolean;
  /** Only outside production, for copying while email runs in log mode. */
  inviteUrl?: string;
}

export interface InvitePreview {
  email: string;
  role: UserRole;
  firstName: string | null;
  restaurant: { name: string; logoUrl: string | null };
  expiresAt: string;
}

// --- Live orders -----------------------------------------------------------------

export interface AdminOrderSummary {
  id: string;
  status: OrderStatus;
  table: { id: string; label: string } | null;
  itemCount: number;
  totalAmount: string;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

// --- Reports ----------------------------------------------------------------------

export interface MetricWithChange {
  value: number;
  /** Same weekday last week; null when there's nothing to compare against. */
  previous: number | null;
  /** Percent change vs previous; null when previous is 0/null. */
  changePercent: number | null;
}

export interface TodayReport {
  date: string; // restaurant-local YYYY-MM-DD
  currency: string;
  orderValue: MetricWithChange;
  orderCount: MetricWithChange;
  averageOrderValue: MetricWithChange;
  /** Minutes from ORDERED to READY_TO_SERVE (table log); null if none yet. */
  averageCookMinutes: MetricWithChange;
  openTables: number;
  tablesByStatus: Partial<Record<TableStatus, number>>;
}

export interface SalesPoint {
  bucket: string; // ISO date (day) or ISO datetime (hour), restaurant-local
  orderValue: number;
  orderCount: number;
}

export interface TopItem {
  menuItemId: string;
  name: string;
  quantity: number;
  orderValue: number;
}

export interface StaffPerformance {
  userId: string;
  name: string;
  role: UserRole;
  tablesServed: number;
  tablesCleared: number;
  overrides: number;
  /** Average minutes from seating to cleared, for tables they cleared. */
  averageTurnMinutes: number | null;
}
