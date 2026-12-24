import type { Metadata } from "next";
import { Suspense } from "react";
import { NewOrder } from "./new-order";

export const metadata: Metadata = { title: "New order" };

export default function NewOrderPage() {
  return (
    <Suspense>
      <NewOrder />
    </Suspense>
  );
}
