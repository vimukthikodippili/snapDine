import type { Metadata } from "next";
import { GuestCheckout } from "@/components/guest/guest-checkout";

export const metadata: Metadata = { title: "Pay bill" };

export default function Page() {
  return <GuestCheckout />;
}
