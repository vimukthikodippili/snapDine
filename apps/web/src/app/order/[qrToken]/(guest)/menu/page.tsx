import type { Metadata } from "next";
import { GuestMenu } from "@/components/guest/guest-menu";

export const metadata: Metadata = { title: "Menu" };

export default function Page() {
  return <GuestMenu />;
}
