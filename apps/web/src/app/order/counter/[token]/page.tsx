import type { Metadata } from "next";
import { CounterOrder } from "./counter-order";

// The link carries the shop's counter token: keep it out of search engines
// and never leak it via Referer.
export const metadata: Metadata = {
  title: "Order",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function CounterOrderPage({ params }: { params: { token: string } }) {
  return <CounterOrder token={decodeURIComponent(params.token)} />;
}
