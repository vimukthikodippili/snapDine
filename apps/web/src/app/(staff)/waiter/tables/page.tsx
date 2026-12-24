import type { Metadata } from "next";
import { Suspense } from "react";
import { FloorSkeleton } from "@/components/tables/floor-skeleton";
import { WaiterFloor } from "./waiter-floor";

export const metadata: Metadata = { title: "My tables" };

export default function WaiterTablesPage() {
  // ?table= deep links (bell, toasts) read search params on the client.
  return (
    <Suspense fallback={<FloorSkeleton />}>
      <WaiterFloor />
    </Suspense>
  );
}
