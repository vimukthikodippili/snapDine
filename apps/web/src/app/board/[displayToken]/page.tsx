import type { Metadata } from "next";
import { BoardScreen } from "./board-screen";

// A wall screen opened with a secret link: never indexed, never leaks the URL.
export const metadata: Metadata = {
  title: "Order pickup",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function BoardPage({ params }: { params: { displayToken: string } }) {
  return <BoardScreen displayToken={params.displayToken} />;
}
