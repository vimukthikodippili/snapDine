"use client";

import { Skeleton } from "@snapdine/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { homeFor } from "@/components/staff/staff-nav";
import { useAuth } from "@/lib/auth/auth-context";

// /dashboard is a stable entry point (post-login default, old links): it
// forwards each role to its own workspace, keeping query params such as
// ?welcome=1.
function RoleRedirect() {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  useEffect(() => {
    if (!user) return;
    const query = searchParams.toString();
    router.replace(`${homeFor(user)}${query ? `?${query}` : ""}`);
  }, [user, router, searchParams]);
  return <Skeleton className="h-9 w-64" aria-label="Opening your workspace" />;
}

export default function DashboardPage() {
  return (
    <Suspense>
      <RoleRedirect />
    </Suspense>
  );
}
