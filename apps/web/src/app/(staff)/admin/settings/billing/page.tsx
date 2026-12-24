"use client";

import { Button, EmptyState, ErrorState, Skeleton } from "@snapdine/ui";
import { Lock } from "lucide-react";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useBillingOverview } from "@/lib/billing/use-billing";
import { BillingView } from "./billing-view";

export default function BillingPage() {
  const { user } = useAuth();
  const overview = useBillingOverview();

  // Managers can see every other setting, but money stays with the owner
  // (the API enforces the same with OwnerOnlyGuard).
  if (user && !user.isOwner) {
    return (
      <EmptyState
        icon={<Lock />}
        title="Only the account owner can manage billing"
        description="Plans, invoices and payment details are kept to the owner’s account. Ask them if something needs changing."
      />
    );
  }
  if (overview.isPending) {
    return (
      <div className="space-y-6" aria-busy aria-label="Loading billing">
        <Skeleton className="h-9 w-40" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-56 rounded-xl lg:col-span-2" />
          <Skeleton className="h-56 rounded-xl" />
        </div>
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    );
  }
  if (overview.isError) {
    return (
      <ErrorState
        title="Couldn’t load billing"
        description={errorMessage(overview.error)}
        action={<Button onClick={() => overview.refetch()}>Try again</Button>}
      />
    );
  }
  return <BillingView overview={overview.data} />;
}
