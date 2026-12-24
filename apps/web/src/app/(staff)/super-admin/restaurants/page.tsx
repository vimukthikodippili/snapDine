"use client";

import { Skeleton } from "@snapdine/ui";
import { Suspense } from "react";
import { RestaurantsConsole } from "./restaurants-console";

// Super admin: every restaurant on SnapDine, its plan, billing state and MRR,
// with audited support actions. Filters live in the URL (needs Suspense).
export default function SuperAdminRestaurantsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
      <RestaurantsConsole />
    </Suspense>
  );
}
