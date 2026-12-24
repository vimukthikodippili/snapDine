"use client";

import type { PosConfig } from "@snapdine/types";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, cn, toast } from "@snapdine/ui";
import { Calculator, Lock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { formatMinor, toMinor } from "@/lib/money";
import { useShiftActions } from "@/lib/pos/use-pos";
import { Keypad, typeAmount } from "./keypad";

/** No shift yet: pick a till, count the float, start selling. */
export function OpenShiftCard({ config }: { config: PosConfig }) {
  const active = config.registers.filter((r) => r.isActive);
  const free = active.filter((r) => !r.openShift);
  const [registerId, setRegisterId] = useState<string | null>(free[0]?.id ?? null);
  const [float, setFloat] = useState("");
  const { open } = useShiftActions();

  if (!active.length) {
    return (
      <EmptyState
        icon={<Calculator />}
        title="No register set up yet"
        description={
          config.canApprove
            ? "Add a register (a till) in Business & POS settings, then open a shift on it."
            : "Ask a manager to add a register in Business & POS settings."
        }
        action={
          config.canApprove ? (
            <Button asChild>
              <Link href="/admin/settings/business">Set up registers</Link>
            </Button>
          ) : undefined
        }
      />
    );
  }

  const submit = () => {
    if (!registerId) return;
    open.mutate(
      { registerId, openingFloat: float || "0" },
      {
        onSuccess: () => toast.success("Shift open — happy selling!"),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  return (
    <div className="mx-auto grid max-w-3xl gap-4 py-6 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Open your shift</CardTitle>
          <CardDescription>Choose your till and count the cash already in the drawer.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2" role="radiogroup" aria-label="Register">
          {active.map((r) => {
            const busy = !!r.openShift;
            return (
              <button
                key={r.id}
                type="button"
                role="radio"
                aria-checked={registerId === r.id}
                disabled={busy}
                onClick={() => setRegisterId(r.id)}
                className={cn(
                  "flex w-full items-center justify-between rounded-xl border-2 p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60",
                  registerId === r.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent",
                )}
              >
                <span>
                  <span className="block font-semibold">{r.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {busy ? `In use by ${r.openShift!.cashierName}` : `Code ${r.code} · free`}
                  </span>
                </span>
                {busy && <Lock className="size-4 text-muted-foreground" aria-label="In use" />}
              </button>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Opening float</CardTitle>
          <CardDescription>Cash in the drawer before the first sale.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="rounded-xl bg-muted px-4 py-3 text-right text-3xl font-bold tabular-nums" aria-live="polite">
            {formatMinor(toMinor(float || "0"), config.currency)}
          </p>
          <Keypad onKey={(k) => setFloat((f) => typeAmount(f, k))} />
          <Button size="lg" className="h-14 w-full text-lg" onClick={submit} loading={open.isPending} disabled={!registerId}>
            Open shift
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
