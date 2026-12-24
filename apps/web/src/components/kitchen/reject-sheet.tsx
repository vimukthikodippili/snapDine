"use client";

import { RejectionReason, type KitchenTicket } from "@snapdine/types";
import {
  Button,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Textarea,
  cn,
} from "@snapdine/ui";
import { Ban, Clock3, Flame, HelpCircle, PackageX, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";

const REASONS: Array<{ value: RejectionReason; label: string; hint: string; icon: LucideIcon }> = [
  { value: RejectionReason.OUT_OF_STOCK, label: "Item out of stock", hint: "Mark it sold out too", icon: PackageX },
  { value: RejectionReason.TOO_BUSY, label: "Too busy", hint: "Guests can try again later", icon: Flame },
  { value: RejectionReason.KITCHEN_CLOSING, label: "Kitchen closing", hint: "No more orders tonight", icon: Clock3 },
  { value: RejectionReason.OTHER, label: "Other", hint: "Add a note for the team", icon: HelpCircle },
];

export interface RejectInput {
  reason: RejectionReason;
  note?: string;
  soldOutItemIds?: string[];
}

// Rejecting is rare and irreversible, so it asks *why* — the guest sees a
// friendly version of the reason, and "out of stock" can 86 the dish at once.
export function RejectSheet({
  ticket,
  onOpenChange,
  onConfirm,
  pending,
}: {
  ticket: KitchenTicket | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (input: RejectInput) => void;
  pending?: boolean;
}) {
  const [reason, setReason] = useState<RejectionReason | null>(null);
  const [note, setNote] = useState("");
  const [soldOut, setSoldOut] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    setReason(null);
    setNote("");
    setSoldOut(new Set());
  }, [ticket?.id]);

  // Distinct dishes on the ticket (the same dish can appear twice with different notes).
  const dishes = ticket
    ? [...new Map(ticket.items.map((i) => [i.menuItemId, i])).values()]
    : [];

  const choose = (value: RejectionReason) => {
    setReason(value);
    // Out of stock: pre-select dishes that are already flagged, else all of them
    // if there's only one — the cook unticks what's still available.
    if (value === RejectionReason.OUT_OF_STOCK && soldOut.size === 0) {
      const flagged = dishes.filter((d) => !d.isAvailable).map((d) => d.menuItemId);
      setSoldOut(new Set(flagged.length ? flagged : dishes.length === 1 ? [dishes[0]!.menuItemId] : []));
    }
  };
  const toggle = (id: string) =>
    setSoldOut((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = () => {
    if (!reason) return;
    onConfirm({
      reason,
      note: note.trim() || undefined,
      soldOutItemIds:
        reason === RejectionReason.OUT_OF_STOCK && soldOut.size ? [...soldOut] : undefined,
    });
  };

  return (
    <Sheet open={!!ticket} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Reject order {ticket ? `#${ticket.code}` : ""}</SheetTitle>
          <SheetDescription>
            {ticket?.table ? `Table ${ticket.table.label}` : "This table"} will be told right away. This can&apos;t be undone.
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-semibold">Why?</legend>
            <div className="grid grid-cols-2 gap-3">
              {REASONS.map(({ value, label, hint, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={reason === value}
                  onClick={() => choose(value)}
                  className={cn(
                    "flex min-h-24 flex-col items-start gap-1 rounded-xl border-2 p-3 text-left transition active:scale-[0.98]",
                    reason === value
                      ? "border-destructive bg-tone-danger-subtle text-tone-danger-foreground"
                      : "bg-background hover:bg-accent",
                  )}
                >
                  <Icon className="size-6" aria-hidden />
                  <span className="text-base font-bold">{label}</span>
                  <span className="text-xs opacity-80">{hint}</span>
                </button>
              ))}
            </div>
          </fieldset>

          {reason === RejectionReason.OUT_OF_STOCK && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-semibold">Mark sold out</legend>
              <p className="text-sm text-muted-foreground">Guests stop seeing these immediately.</p>
              <ul className="space-y-2">
                {dishes.map((dish) => {
                  const checked = soldOut.has(dish.menuItemId);
                  return (
                    <li key={dish.menuItemId}>
                      <label
                        className={cn(
                          "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-2 px-4 text-base font-semibold",
                          checked && "border-destructive bg-tone-danger-subtle",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="size-6 accent-[hsl(var(--destructive))]"
                          checked={checked}
                          onChange={() => toggle(dish.menuItemId)}
                        />
                        {dish.name}
                        {!dish.isAvailable && (
                          <span className="ml-auto text-xs font-bold uppercase text-tone-danger-foreground">
                            Already sold out
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          )}

          <div className="space-y-2">
            <label htmlFor="reject-note" className="text-sm font-semibold">
              Note for the team <span className="font-normal text-muted-foreground">(optional, not shown to guests)</span>
            </label>
            <Textarea
              id="reject-note"
              value={note}
              maxLength={200}
              rows={2}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Fryer down"
            />
          </div>
        </SheetBody>
        <div className="flex gap-3 border-t px-6 py-4">
          <Button variant="outline" size="lg" className="h-14" onClick={() => onOpenChange(false)} disabled={pending}>
            Keep order
          </Button>
          <Button
            variant="destructive"
            size="lg"
            className="h-14 flex-1"
            disabled={!reason}
            loading={pending}
            onClick={submit}
          >
            {!pending && <Ban />} Reject order
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
