"use client";

import { Button, ErrorState } from "@snapdine/ui";
import { RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

// Route-level error boundary: anything a page throws while rendering lands
// here instead of a blank screen. The digest lets support match it to
// server logs without showing users a stack trace.
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-dvh items-center justify-center">
      <ErrorState
        icon={<TriangleAlert />}
        title="Something went wrong"
        description={
          <>
            An unexpected error stopped this page from loading. Please try again.
            {error.digest && (
              <span className="mt-2 block font-mono text-xs opacity-70">
                Reference: {error.digest}
              </span>
            )}
          </>
        }
        action={
          <>
            <Button onClick={reset}>
              <RotateCcw /> Try again
            </Button>
            <Button asChild variant="outline">
              <Link href="/">Go home</Link>
            </Button>
          </>
        }
      />
    </main>
  );
}
