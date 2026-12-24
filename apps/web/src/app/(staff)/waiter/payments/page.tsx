import type { Metadata } from "next";
import { Suspense } from "react";
import { Checkout } from "./checkout";

export const metadata: Metadata = { title: "Take payment" };

export default function PaymentsPage() {
  return (
    <Suspense>
      <Checkout />
    </Suspense>
  );
}
