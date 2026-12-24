import type { Metadata } from "next";
import { GuestShell } from "@/components/guest/guest-shell";

export const metadata: Metadata = {
  // Guest URLs carry the table's QR token: keep them out of search engines
  // and never leak them to third parties via Referer.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function GuestLayout({
  params,
  children,
}: {
  params: { qrToken: string };
  children: React.ReactNode;
}) {
  return <GuestShell qrToken={decodeURIComponent(params.qrToken)}>{children}</GuestShell>;
}
