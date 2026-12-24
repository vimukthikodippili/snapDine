import type { Metadata } from "next";
import { Earnings } from "./earnings";

export const metadata: Metadata = { title: "My earnings" };

export default function EarningsPage() {
  return <Earnings />;
}
