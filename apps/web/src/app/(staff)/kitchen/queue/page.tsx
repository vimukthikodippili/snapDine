import type { Metadata } from "next";
import { KitchenBoard } from "@/components/kitchen/kitchen-board";

export const metadata: Metadata = { title: "Kitchen" };

export default function KitchenQueuePage() {
  return <KitchenBoard />;
}
