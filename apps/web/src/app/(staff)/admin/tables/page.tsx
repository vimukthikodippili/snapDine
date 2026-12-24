"use client";

import { PageHeader, Tabs, TabsContent, TabsList, TabsTrigger } from "@snapdine/ui";
import { LayoutGrid, QrCode } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useLiveFloor } from "@/lib/tables/use-live-floor";
import { AdminFloor } from "./admin-floor";
import { TablesManager } from "./tables-manager";

function TablesPageInner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = searchParams.get("view") === "manage" ? "manage" : "floor";
  // Shared with the floor tab via the same cache: one fetch, live for both.
  const { floor, tables } = useLiveFloor();

  return (
    <div className="space-y-6">
      <Tabs
        value={view}
        onValueChange={(next) => {
          const params = new URLSearchParams(searchParams);
          if (next === "manage") params.set("view", "manage");
          else params.delete("view");
          router.replace(`${pathname}${params.size ? `?${params}` : ""}`, { scroll: false });
        }}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <PageHeader
            title="Tables & QR codes"
            description={
              view === "floor"
                ? "Live occupancy — updates as guests scan, order and pay."
                : "Add tables, print QR codes and assign sections."
            }
          />
          <TabsList aria-label="Tables view">
            <TabsTrigger value="floor">
              <LayoutGrid /> Live floor
            </TabsTrigger>
            <TabsTrigger value="manage">
              <QrCode /> Manage & print
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="floor">
          <AdminFloor embedded />
        </TabsContent>
        <TabsContent value="manage">
          <TablesManager tables={tables} loading={floor.isPending} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function AdminTablesPage() {
  return (
    <Suspense>
      <TablesPageInner />
    </Suspense>
  );
}
