import type { Metadata } from "next";
import { Resume } from "@/components/guest/resume";

export const metadata: Metadata = { title: "Menu" };

// Module 1's read-only guest menu lived here; the full ordering app is now
// under /order/{qrToken}/menu. Old links resume the active session.
export default function MenuPage() {
  return <Resume />;
}
