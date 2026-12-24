import type { Metadata } from "next";
import { AcceptInvite } from "./accept-invite";

export const metadata: Metadata = {
  title: "Join your team",
  // The URL carries a single-use credential.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function InvitePage({ params }: { params: { token: string } }) {
  return <AcceptInvite token={decodeURIComponent(params.token)} />;
}
