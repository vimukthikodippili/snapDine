"use client";

import { Button } from "@snapdine/ui";
import { Download, Share, X } from "lucide-react";
import { useEffect, useState } from "react";

const DISMISSED = "snapdine.install-dismissed";
export const ORDERED_ONCE = "snapdine.ordered-once";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function flag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function setFlag(key: string) {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // ignore
  }
}

/** Call after the guest's first order: that's when the prompt makes sense. */
export function markOrderedOnce() {
  setFlag(ORDERED_ONCE);
  window.dispatchEvent(new Event(ORDERED_ONCE));
}

/** Pure: should we offer "add to home screen" right now? */
export function shouldOfferInstall(opts: { orderedOnce: boolean; dismissed: boolean; standalone: boolean; canPrompt: boolean; ios: boolean }) {
  return opts.orderedOnce && !opts.dismissed && !opts.standalone && (opts.canPrompt || opts.ios);
}

// "Add SnapDine to your home screen" — offered only after the first order
// (never as a pop-up on arrival), remembered when dismissed, and replaced by
// a Share-sheet hint on iOS, which has no install prompt.
export function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [orderedOnce, setOrderedOnce] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [env, setEnv] = useState({ standalone: false, ios: false });

  useEffect(() => {
    setOrderedOnce(flag(ORDERED_ONCE));
    setDismissed(flag(DISMISSED));
    setEnv({
      standalone:
        window.matchMedia?.("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true,
      ios: /iphone|ipad|ipod/i.test(navigator.userAgent),
    });
    const capture = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const ordered = () => setOrderedOnce(true);
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener(ORDERED_ONCE, ordered);
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener(ORDERED_ONCE, ordered);
    };
  }, []);

  const show = shouldOfferInstall({ orderedOnce, dismissed, ...env, canPrompt: !!deferred });
  if (!show) return null;

  const dismiss = () => {
    setFlag(DISMISSED);
    setDismissed(true);
  };

  return (
    <aside
      aria-label="Install the app"
      className="fixed inset-x-4 top-20 z-40 mx-auto flex max-w-md items-center gap-3 rounded-2xl border bg-card p-4 shadow-soft motion-safe:animate-fade-in-up"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
        {env.ios ? <Share className="size-5" aria-hidden /> : <Download className="size-5" aria-hidden />}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">Add SnapDine to your home screen</p>
        <p className="text-muted-foreground">
          {env.ios ? "Tap Share, then “Add to Home Screen”." : "Open it like an app next time — no scanning needed."}
        </p>
      </div>
      {!env.ios && deferred && (
        <Button
          size="sm"
          onClick={async () => {
            await deferred.prompt();
            await deferred.userChoice.catch(() => undefined);
            setDeferred(null);
            dismiss();
          }}
        >
          Add
        </Button>
      )}
      <button type="button" aria-label="Not now" onClick={dismiss} className="grid size-8 place-items-center rounded-full hover:bg-accent">
        <X className="size-4" />
      </button>
    </aside>
  );
}
