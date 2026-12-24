"use client";

import { ErrorCode, POS_LIMITS } from "@snapdine/types";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, cn } from "@snapdine/ui";
import { Lock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, errorMessage } from "@/lib/api-client";
import { Keypad, type KeypadKey } from "./keypad";

// One PIN pad for every approval at the register: big discounts, refunds.
// The manager types their PIN on the cashier's screen; wrong tries count
// (the API locks the till's account after three).

export function ManagerPinModal({
  open,
  onOpenChange,
  title = "Manager approval",
  description,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  /** Resolves when approved; throws the API error otherwise. */
  onSubmit: (pin: string) => Promise<unknown>;
}) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setPin("");
      setError(null);
    }
  }, [open]);

  const submit = async (value = pin) => {
    if (value.length < POS_LIMITS.pinMinLength || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(value);
      onOpenChange(false);
    } catch (e) {
      setPin("");
      if (e instanceof ApiError && e.code === ErrorCode.PIN_LOCKED) {
        setLockedUntil(String(e.details[0]?.lockedUntil ?? ""));
      }
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onKey = (key: KeypadKey) => {
    if (key === "back") return setPin((p) => p.slice(0, -1));
    if (key === "." || key === "00") return;
    if (busy || pin.length >= POS_LIMITS.pinMaxLength) return;
    // Not inside a state updater: React may run those twice, and every
    // submit counts towards the lockout.
    const next = pin + key;
    setPin(next);
    if (next.length === POS_LIMITS.pinMaxLength) void submit(next);
  };

  const locked = !!lockedUntil && new Date(lockedUntil) > new Date();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-sm"
        onKeyDown={(e) => {
          if (/^\d$/.test(e.key)) onKey(e.key as KeypadKey);
          else if (e.key === "Backspace") onKey("back");
          else if (e.key === "Enter") void submit();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-primary" aria-hidden />
            {title}
          </DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <div className="flex justify-center gap-3 py-2" aria-label={`${pin.length} digits entered`} role="status">
          {Array.from({ length: Math.max(POS_LIMITS.pinMinLength, pin.length) }).map((_, i) => (
            <span
              key={i}
              className={cn(
                "size-4 rounded-full border-2 transition",
                i < pin.length ? "border-primary bg-primary" : "border-muted-foreground/40",
                error && "border-tone-danger",
              )}
            />
          ))}
        </div>
        <p className={cn("min-h-5 text-center text-sm", error ? "text-tone-danger-foreground" : "text-muted-foreground")} role="alert">
          {error ?? "A manager enters their PIN"}
        </p>

        {locked ? (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-tone-danger-subtle p-4 text-center text-sm text-tone-danger-foreground">
            <Lock className="size-5" aria-hidden />
            Approvals are locked on this account until{" "}
            {new Date(lockedUntil!).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
          </div>
        ) : (
          <Keypad decimal={false} onKey={onKey} disabled={busy} />
        )}
        <Button
          className="w-full"
          size="lg"
          onClick={() => void submit()}
          loading={busy}
          disabled={locked || pin.length < POS_LIMITS.pinMinLength}
        >
          Approve
        </Button>
      </DialogContent>
    </Dialog>
  );
}
