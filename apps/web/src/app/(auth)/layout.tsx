import { Logo, TableStatusBadge } from "@snapdine/ui";
import { TableStatus } from "@snapdine/types";
import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Brand panel — hidden on small screens so the form is first. */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-foreground p-10 text-background lg:flex">
        <div className="pointer-events-none absolute inset-0 bg-brand-glow opacity-60" />
        <Link href="/" className="relative" aria-label="SnapDine home">
          <Logo className="[&_span]:text-background" />
        </Link>
        <div className="relative space-y-6">
          <blockquote className="max-w-md text-2xl font-semibold leading-snug">
            &ldquo;Table four needs the bill&rdquo; — before they even wave.
          </blockquote>
          <div className="flex flex-wrap gap-2">
            <TableStatusBadge status={TableStatus.AVAILABLE} />
            <TableStatusBadge status={TableStatus.ORDERED} />
            <TableStatusBadge status={TableStatus.READY_TO_SERVE} />
            <TableStatusBadge status={TableStatus.NEEDS_BILL} />
          </div>
        </div>
        <p className="relative text-sm opacity-60">
          Real-time ordering for restaurants.
        </p>
      </aside>

      <div className="flex flex-col">
        <header className="flex h-16 items-center justify-between px-4 sm:px-6">
          <Link href="/" className="lg:invisible" aria-label="SnapDine home">
            <Logo />
          </Link>
          <ThemeToggle />
        </header>
        <main className="flex flex-1 items-center justify-center px-4 pb-16 sm:px-6">
          <div className="w-full max-w-md animate-fade-in-up">{children}</div>
        </main>
      </div>
    </div>
  );
}
