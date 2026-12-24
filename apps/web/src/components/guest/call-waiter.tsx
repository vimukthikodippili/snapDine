"use client";

import { TableCallReason, TableCallStatus } from "@snapdine/types";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  toast,
} from "@snapdine/ui";
import { BellRing, Check, GlassWater, HandHelping, Loader2, ReceiptText, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useTableCall } from "@/lib/guest/use-guest-api";

const REASONS: Array<{ value: TableCallReason; label: string; hint: string; icon: LucideIcon }> = [
  { value: TableCallReason.WAITER, label: "Need help", hint: "Questions, more napkins, anything", icon: HandHelping },
  { value: TableCallReason.BILL, label: "Ask for the bill", hint: "We’ll bring it over", icon: ReceiptText },
  { value: TableCallReason.HELP, label: "Water & other", hint: "Refills and table needs", icon: GlassWater },
];

/** What the floating button says for the table's current call. */
export function callLabel(status: TableCallStatus | undefined, by: string | null | undefined): string {
  if (status === TableCallStatus.OPEN) return "Calling…";
  if (status === TableCallStatus.ACKNOWLEDGED) return `${by ?? "Your waiter"} is on the way`;
  return "Call waiter";
}

// Floating "Call waiter" — always there, no order needed. Pressing again
// while a call is open just shows its progress (the API dedupes too).
export function CallWaiterButton() {
  const { call, create } = useTableCall();
  const [open, setOpen] = useState(false);
  const state = call.data;
  const active = state && state.status !== TableCallStatus.RESOLVED ? state : null;

  const send = (reason: TableCallReason) =>
    create.mutate(reason, {
      onSuccess: () => {
        setOpen(false);
        navigator.vibrate?.(30);
        toast.success("Your waiter has been called", { description: "They’ll be with you shortly." });
      },
      onError: (error) => {
        setOpen(false);
        if (error instanceof ApiError && error.code === "TABLE_CALL_COOLDOWN") {
          toast.info(error.message);
          return;
        }
        toast.error("Couldn’t call your waiter", { description: errorMessage(error) });
      },
    });

  return (
    <>
      <button
        type="button"
        onClick={() => (active ? toast.info(callLabel(active.status, active.acknowledgedBy)) : setOpen(true))}
        aria-live="polite"
        className={cn(
          "fixed bottom-[calc(9rem+env(safe-area-inset-bottom))] right-4 z-30 inline-flex h-12 items-center gap-2 rounded-full px-4 text-sm font-bold shadow-lg transition active:scale-95",
          active?.status === TableCallStatus.ACKNOWLEDGED
            ? "bg-tone-success text-white"
            : active
              ? "bg-tone-warning text-tone-warning-foreground"
              : "bg-card text-foreground ring-1 ring-border",
        )}
      >
        {active?.status === TableCallStatus.ACKNOWLEDGED ? (
          <Check className="size-4" aria-hidden />
        ) : active ? (
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
        ) : (
          <BellRing className="size-4" aria-hidden />
        )}
        {callLabel(active?.status, active?.acknowledgedBy)}
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Call your waiter</SheetTitle>
            <SheetDescription>No need to order first — tell us what you need.</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            {REASONS.map(({ value, label, hint, icon: Icon }) => (
              <button
                key={value}
                type="button"
                disabled={create.isPending}
                onClick={() => send(value)}
                className="flex w-full items-center gap-4 rounded-2xl border-2 p-4 text-left transition hover:bg-accent active:scale-[0.99] disabled:opacity-60"
              >
                <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <Icon className="size-6" aria-hidden />
                </span>
                <span>
                  <span className="block text-base font-bold">{label}</span>
                  <span className="block text-sm text-muted-foreground">{hint}</span>
                </span>
              </button>
            ))}
          </SheetBody>
        </SheetContent>
      </Sheet>
    </>
  );
}
