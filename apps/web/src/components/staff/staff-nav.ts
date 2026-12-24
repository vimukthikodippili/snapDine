import type { AuthUserProfile, UserRole } from "@snapdine/types";
import {
  BarChart3,
  Building2,
  Calculator,
  ChefHat,
  History,
  CirclePlus,
  Coins,
  CreditCard,
  LayoutDashboard,
  LayoutGrid,
  NotebookPen,
  Package,
  ReceiptText,
  ScrollText,
  Settings,
  Store,
  Timer,
  UsersRound,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Match only the exact path (for "/admin", which prefixes everything). */
  exact?: boolean;
  /** Shown to the account owner only (billing). */
  ownerOnly?: boolean;
  /** Module 11: hidden when the business has switched this off. */
  feature?: "tables" | "kitchen";
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const ADMIN: UserRole = "RESTAURANT_ADMIN" as UserRole;
const WAITER: UserRole = "WAITER" as UserRole;
const KITCHEN: UserRole = "KITCHEN" as UserRole;
const SUPER_ADMIN: UserRole = "SUPER_ADMIN" as UserRole;
const CASHIER: UserRole = "CASHIER" as UserRole;

// Who may open which staff area. The API enforces the same rules; this
// keeps people from landing on a screen that can only show errors.
const AREA_ROLES: Array<{ prefix: string; roles: UserRole[] }> = [
  { prefix: "/admin", roles: [ADMIN] },
  { prefix: "/waiter", roles: [WAITER] },
  { prefix: "/kitchen", roles: [KITCHEN, ADMIN] },
  { prefix: "/pos", roles: [CASHIER, ADMIN] },
  { prefix: "/super-admin", roles: [SUPER_ADMIN] },
];

export function canOpen(user: AuthUserProfile, pathname: string): boolean {
  const area = AREA_ROLES.find((a) => pathname.startsWith(a.prefix));
  return !area || area.roles.includes(user.role);
}

export function homeFor(user: AuthUserProfile): string {
  switch (user.role) {
    case "RESTAURANT_ADMIN":
      return "/admin";
    case "WAITER":
      return "/waiter/tables";
    case "KITCHEN":
      return "/kitchen/queue";
    case "CASHIER":
      return "/pos/register";
    case "SUPER_ADMIN":
      return "/super-admin/restaurants";
    default:
      return "/login";
  }
}

// Admin sidebar, grouped the way an owner thinks about the business.
export const ADMIN_NAV: NavGroup[] = [
  {
    label: "Operate",
    items: [
      { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
      { href: "/admin/orders", label: "Orders", icon: ReceiptText },
      { href: "/pos/register", label: "Register", icon: Calculator },
      { href: "/admin/tables", label: "Tables & QR", icon: LayoutGrid, feature: "tables" },
      { href: "/kitchen/queue", label: "Kitchen view", icon: ChefHat, feature: "kitchen" },
    ],
  },
  {
    label: "Manage",
    items: [
      { href: "/admin/menu", label: "Menu", icon: UtensilsCrossed },
      { href: "/admin/inventory", label: "Inventory", icon: Package },
      { href: "/admin/staff", label: "Staff", icon: UsersRound },
      { href: "/admin/reports", label: "Reports", icon: BarChart3, exact: true },
      { href: "/admin/reports/pos", label: "Counter sales", icon: Calculator },
      { href: "/admin/audit-log", label: "Activity log", icon: ScrollText },
      { href: "/admin/settings", label: "Settings", icon: Settings, exact: true },
      { href: "/admin/settings/business", label: "Business & POS", icon: Building2 },
      { href: "/admin/settings/billing", label: "Billing", icon: CreditCard, ownerOnly: true },
    ],
  },
];

// The register's own top bar (cashiers, and admins working the till).
export const POS_NAV: NavItem[] = [
  { href: "/pos/register", label: "Register", icon: Calculator },
  { href: "/pos/shifts", label: "Shift", icon: Timer },
  { href: "/pos/history", label: "Sales", icon: History },
];

/** Does the business use this screen? (Unknown yet → show it.) */
export function featureOn(
  item: NavItem,
  flags: { tablesEnabled?: boolean; kitchenEnabled?: boolean } | undefined,
): boolean {
  if (!item.feature || !flags) return true;
  return item.feature === "tables" ? flags.tablesEnabled !== false : flags.kitchenEnabled !== false;
}

// Waiter/kitchen top-bar navigation.
export function navFor(user: AuthUserProfile): NavItem[] {
  switch (user.role) {
    case "WAITER":
      return [
        { href: "/waiter/tables", label: "My tables", icon: NotebookPen },
        { href: "/waiter/order/new", label: "New order", icon: CirclePlus },
        { href: "/waiter/earnings", label: "Earnings", icon: Coins },
      ];
    case "KITCHEN":
      return [
        { href: "/kitchen/queue", label: "Kitchen", icon: ChefHat },
        { href: "/kitchen/stock", label: "Stock", icon: Package },
      ];
    case "CASHIER":
      return POS_NAV;
    case "SUPER_ADMIN":
      return [{ href: "/super-admin/restaurants", label: "Restaurants", icon: Store }];
    default:
      return [];
  }
}

export function isActive(item: NavItem, pathname: string): boolean {
  return item.exact ? pathname === item.href : pathname.startsWith(item.href);
}

export function roleLabel(user: AuthUserProfile): string {
  switch (user.role) {
    case "RESTAURANT_ADMIN":
      return user.isOwner ? "Owner" : "Manager";
    case "WAITER":
      return "Waiter";
    case "KITCHEN":
      return "Kitchen";
    case "CASHIER":
      return "Cashier";
    case "SUPER_ADMIN":
      return "Platform admin";
    default:
      return "Staff";
  }
}
