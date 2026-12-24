import type { BillingStatus } from "@snapdine/types";
import { Badge } from "@snapdine/ui";
import { STATUS_META } from "@/lib/billing/billing-ui";

/** A restaurant's SaaS billing status (owner billing page + super admin console). */
export function BillingStatusBadge({ status }: { status: BillingStatus }) {
  const meta = STATUS_META[status];
  return (
    <Badge variant={meta.tone === "info" ? "secondary" : meta.tone} title={meta.hint}>
      {meta.label}
    </Badge>
  );
}
