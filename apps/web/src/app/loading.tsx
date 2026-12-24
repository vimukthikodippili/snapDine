import { Logo } from "@snapdine/ui";

// Shown while a route segment's server work is in flight.
export default function Loading() {
  return (
    <div
      className="flex min-h-dvh items-center justify-center"
      role="status"
      aria-label="Loading"
    >
      <Logo showText={false} className="animate-pulse" />
    </div>
  );
}
