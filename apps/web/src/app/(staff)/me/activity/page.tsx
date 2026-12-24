import type { Metadata } from "next";
import { Suspense } from "react";
import { AuditLogScreen } from "@/components/audit/audit-log-screen";

export const metadata: Metadata = { title: "My activity" };

export default function MyActivityPage() {
  return (
    <Suspense>
      <AuditLogScreen scope="mine" />
    </Suspense>
  );
}
