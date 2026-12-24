import type { Metadata } from "next";
import { Suspense } from "react";
import { InventoryScreen } from "./inventory-screen";

export const metadata: Metadata = { title: "Inventory" };

export default function InventoryPage() {
  return (
    <Suspense>
      <InventoryScreen />
    </Suspense>
  );
}
