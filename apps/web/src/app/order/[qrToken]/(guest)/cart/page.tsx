import type { Metadata } from "next";
import { GuestCart } from "@/components/guest/guest-cart";

export const metadata: Metadata = { title: "Your cart" };

export default function Page() {
  return <GuestCart />;
}
