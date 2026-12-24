import type { Metadata } from "next";
import { OrderStatusPage } from "@/components/guest/order-status";

export const metadata: Metadata = { title: "Your orders" };

export default function Page() {
  return <OrderStatusPage />;
}
