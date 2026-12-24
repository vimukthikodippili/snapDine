import { OrderStatus } from "@snapdine/types";

export type OrderBadgeVariant = "warning" | "success" | "neutral" | "danger" | "secondary";

// One vocabulary for order states everywhere staff see them: admin feed,
// waiter table sheet, KDS.
export const ORDER_STATUS_META: Record<OrderStatus, { label: string; variant: OrderBadgeVariant }> = {
  [OrderStatus.PLACED]: { label: "New", variant: "warning" },
  [OrderStatus.ACCEPTED]: { label: "Accepted", variant: "warning" },
  [OrderStatus.PREPARING]: { label: "Cooking", variant: "warning" },
  [OrderStatus.READY]: { label: "Ready for pickup", variant: "success" },
  [OrderStatus.SERVED]: { label: "Served", variant: "secondary" },
  [OrderStatus.BILLED]: { label: "Paid", variant: "neutral" },
  [OrderStatus.CANCELLED]: { label: "Cancelled", variant: "danger" },
  [OrderStatus.DRAFT]: { label: "Open sale", variant: "secondary" },
  [OrderStatus.HELD]: { label: "On hold", variant: "secondary" },
  [OrderStatus.PENDING_PAYMENT]: { label: "Waiting for payment", variant: "warning" },
  [OrderStatus.EXPIRED]: { label: "Expired", variant: "neutral" },
};

export function orderStatusMeta(status: string) {
  return ORDER_STATUS_META[status as OrderStatus] ?? { label: status, variant: "secondary" as const };
}
