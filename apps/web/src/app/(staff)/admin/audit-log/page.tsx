import type { Metadata } from "next";
import { Suspense } from "react";
import { AuditLogScreen } from "@/components/audit/audit-log-screen";

export const metadata: Metadata = { title: "Activity log" };

export default function AuditLogPage() {
  return (
    <Suspense>
      <AuditLogScreen scope="restaurant" />
    </Suspense>
  );
}
