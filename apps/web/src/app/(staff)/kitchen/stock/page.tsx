import type { Metadata } from "next";
import { Suspense } from "react";
import { KitchenStock } from "@/components/kitchen/kitchen-stock";

export const metadata: Metadata = { title: "Stock" };

export default function KitchenStockPage() {
  return (
    <Suspense>
      <KitchenStock />
    </Suspense>
  );
}
