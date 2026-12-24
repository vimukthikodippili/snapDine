"use client";

import { Button, EmptyState } from "@snapdine/ui";
import { PackageSearch } from "lucide-react";
import Link from "next/link";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";

/**
 * Shown instead of inventory screens when the restaurant's plan doesn't
 * include stock tracking (403 PLAN_UPGRADE_REQUIRED). Calm, not an error:
 * owners get a way forward, everyone else knows whom to ask.
 */
export function PlanUpgradeCard({ error }: { error: unknown }) {
  const { user } = useAuth();
  return (
    <div className="rounded-2xl border bg-card shadow-soft">
      <EmptyState
        icon={<PackageSearch />}
        title="Track stock and never oversell"
        description={errorMessage(error)}
        action={
          user?.isOwner ? (
            <Button asChild>
              <Link href="/admin/settings/billing">See plans</Link>
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}
