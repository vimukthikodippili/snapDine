import type { Metadata } from "next";
import { Resume } from "@/components/guest/resume";

export const metadata: Metadata = { title: "SnapDine" };

export default function ResumePage() {
  return <Resume />;
}
