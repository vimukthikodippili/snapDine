import type { Metadata } from "next";
import { GuestReview } from "@/components/guest/guest-review";

export const metadata: Metadata = { title: "Rate your meal" };

export default function Page() {
  return <GuestReview />;
}
