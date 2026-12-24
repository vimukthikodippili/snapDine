import type { Metadata } from "next";
import { QrLanding } from "./qr-landing";

export const metadata: Metadata = {
  title: "Welcome",
  // QR URLs carry a bearer token: keep them out of search engines and
  // don't leak them to third parties via the Referer header.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function OrderLandingPage({
  params,
}: {
  params: { qrToken: string };
}) {
  return <QrLanding qrToken={decodeURIComponent(params.qrToken)} />;
}
