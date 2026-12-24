"use client";

import type { GuestSessionResponse } from "@snapdine/types";
import { Button, ErrorState, Logo, Skeleton } from "@snapdine/ui";
import {
  ArrowRight,
  Clock,
  ScanLine,
  Sparkles,
  UtensilsCrossed,
  WifiOff,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api-client";
import { RestaurantUnavailable, isRestaurantUnavailable } from "@/components/guest/restaurant-unavailable";
import { saveGuestSession } from "@/lib/guest-session";

type ScanState =
  | { kind: "loading" }
  | { kind: "ready"; session: GuestSessionResponse }
  | { kind: "error"; error: unknown };

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");
}

function LoadingView() {
  return (
    <div className="space-y-6" aria-busy aria-label="Checking your table">
      <Skeleton className="mx-auto size-20 rounded-2xl" />
      <div className="space-y-3">
        <Skeleton className="mx-auto h-7 w-56" />
        <Skeleton className="mx-auto h-5 w-32" />
      </div>
      <Skeleton className="h-12 w-full" />
      <p className="text-center text-sm text-muted-foreground">
        Finding your table…
      </p>
    </div>
  );
}

function WelcomeView({ session, menuHref }: { session: GuestSessionResponse; menuHref: string }) {
  const until = new Date(session.expiresAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <div className="space-y-8 text-center animate-fade-in-up">
      <div className="mx-auto flex size-20 items-center justify-center overflow-hidden rounded-2xl bg-primary text-2xl font-bold text-primary-foreground shadow-soft">
        {session.restaurant.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- restaurant-hosted logos, arbitrary origins
          <img
            src={session.restaurant.logoUrl}
            alt=""
            className="size-full object-cover"
          />
        ) : (
          initials(session.restaurant.name)
        )}
      </div>
      <div className="space-y-3">
        <p className="text-sm font-medium uppercase tracking-wider text-muted-foreground">
          Welcome to
        </p>
        <h1 className="text-balance text-3xl font-bold tracking-tight">
          {session.restaurant.name}
        </h1>
        <span className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-4 py-1.5 text-sm font-semibold text-primary">
          <UtensilsCrossed className="size-4" aria-hidden />
          Table {session.table.label}
        </span>
      </div>
      <Button asChild size="lg" className="w-full">
        <Link href={menuHref}>
          View menu <ArrowRight />
        </Link>
      </Button>
      <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <Clock className="size-3.5" aria-hidden />
        Your table session is active until {until}.
      </p>
    </div>
  );
}

// Maps every failure to plain-language guidance. Guests never see codes,
// and only failures a retry can fix offer a retry button.
function ScanErrorView({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const code = error instanceof ApiError ? error.code : "UNKNOWN";

  if (code === "QR_INVALID" || code === "QR_REVOKED") {
    return (
      <ErrorState
        tone="warning"
        icon={<ScanLine />}
        title="Ask staff to rescan your table"
        description="This QR code has expired or been replaced. A member of staff can give you a fresh one — it only takes a moment."
      />
    );
  }
  if (code === "TABLE_NOT_READY") {
    return (
      <ErrorState
        tone="warning"
        icon={<Sparkles />}
        title="Your table is being prepared"
        description="It'll be ready in a moment — a member of staff will be right with you. Scan again once it's set."
        action={<Button onClick={onRetry}>Scan again</Button>}
      />
    );
  }
  if (isRestaurantUnavailable(code)) {
    return <RestaurantUnavailable />;
  }
  if (code === "RATE_LIMITED") {
    return (
      <ErrorState
        tone="warning"
        icon={<Clock />}
        title="Too many attempts"
        description="Please wait a minute, then try scanning again."
        action={<Button onClick={onRetry}>Try again</Button>}
      />
    );
  }
  return (
    <ErrorState
      icon={<WifiOff />}
      title="We couldn't connect"
      description="Check your internet connection and try again. If it keeps happening, let a member of staff know."
      action={<Button onClick={onRetry}>Try again</Button>}
    />
  );
}

export function QrLanding({ qrToken }: { qrToken: string }) {
  const [state, setState] = useState<ScanState>({ kind: "loading" });
  const router = useRouter();
  const menuHref = `/order/${encodeURIComponent(qrToken)}/menu`;
  const started = useRef(false);

  const scan = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const session = await apiFetch<GuestSessionResponse>(
        `/auth/tables/${encodeURIComponent(qrToken)}/session`,
        { method: "POST" },
      );
      saveGuestSession(session, qrToken);
      setState({ kind: "ready", session });
      // Straight into the menu: the welcome card shows while it loads.
      router.replace(menuHref);
    } catch (error) {
      setState({ kind: "error", error });
    }
  }, [qrToken, router, menuHref]);

  useEffect(() => {
    // Guard against React StrictMode's double effect: one scan per visit.
    if (started.current) return;
    started.current = true;
    void scan();
  }, [scan]);

  return (
    <div className="flex min-h-dvh flex-col bg-brand-glow">
      <header className="flex h-16 items-center justify-center">
        <Logo />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-sm" aria-live="polite">
          {state.kind === "loading" && <LoadingView />}
          {state.kind === "ready" && <WelcomeView session={state.session} menuHref={menuHref} />}
          {state.kind === "error" && (
            <ScanErrorView error={state.error} onRetry={scan} />
          )}
        </div>
      </main>
    </div>
  );
}
