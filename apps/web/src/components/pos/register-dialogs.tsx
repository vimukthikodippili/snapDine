"use client";

import { DiscountType, type PosBillDiscountInput } from "@snapdine/types";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  TagInput,
  cn,
} from "@snapdine/ui";
import { useEffect, useState } from "react";
import { formatMinor, toMinor } from "@/lib/money";

const REASONS = ["Regular customer", "Damaged item", "Staff", "Price match", "Promotion"];

/** Bill or line discount: % or amount, plus a reason (always asked for). */
export function DiscountDialog({
  open,
  onOpenChange,
  title,
  initial,
  initialReason,
  limitPercent,
  canApprove,
  onApply,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  initial: PosBillDiscountInput | null;
  initialReason: string | null;
  limitPercent: number;
  canApprove: boolean;
  onApply: (discount: PosBillDiscountInput | null, reason: string) => void;
}) {
  const [type, setType] = useState<DiscountType>(DiscountType.PERCENT);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (!open) return;
    setType(initial?.type ?? DiscountType.PERCENT);
    setValue(initial ? String(Number(initial.value)) : "");
    setReason(initialReason ?? "");
  }, [open, initial, initialReason]);

  const n = Number(value);
  const invalid = !value || !(n > 0) || (type === DiscountType.PERCENT && n > 100) || !/^\d+(\.\d{1,2})?$/.test(value);
  const overLimit = type === DiscountType.PERCENT && n > limitPercent && !canApprove;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {canApprove ? "You can approve any discount." : `Up to ${limitPercent}% without a manager. More needs their PIN.`}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!invalid && reason.trim()) onApply({ type, value }, reason.trim());
          }}
        >
          <div className="flex gap-2">
            <div className="inline-flex rounded-lg bg-muted p-1" role="radiogroup" aria-label="Discount type">
              {[
                { t: DiscountType.PERCENT, label: "%" },
                { t: DiscountType.AMOUNT, label: "Amount" },
              ].map(({ t, label }) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={type === t}
                  onClick={() => setType(t)}
                  className={cn("rounded-md px-3 py-1.5 text-sm font-semibold", type === t ? "bg-background shadow-sm" : "text-muted-foreground")}
                >
                  {label}
                </button>
              ))}
            </div>
            <Input
              autoFocus
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))}
              aria-label="Discount value"
              placeholder={type === DiscountType.PERCENT ? "10" : "50.00"}
              className="text-lg"
            />
          </div>
          {type === DiscountType.PERCENT && (
            <div className="flex flex-wrap gap-2">
              {[5, 10, 15, 20, 50].map((p) => (
                <Button key={p} type="button" size="sm" variant={value === String(p) ? "default" : "outline"} onClick={() => setValue(String(p))}>
                  {p}%
                </Button>
              ))}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="discount-reason">Reason</Label>
            <Input id="discount-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Why the discount?" />
            <div className="flex flex-wrap gap-1.5">
              {REASONS.map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)} className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium hover:bg-accent">
                  {r}
                </button>
              ))}
            </div>
          </div>
          {overLimit && (
            <p className="rounded-lg bg-tone-warning-subtle px-3 py-2 text-sm text-tone-warning-foreground" role="status">
              Above your {limitPercent}% limit — a manager will be asked for their PIN.
            </p>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            {initial ? (
              <Button type="button" variant="ghost" onClick={() => onApply(null, "")}>
                Remove discount
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" disabled={invalid || !reason.trim()}>
              Apply
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Quick sale (name + price) or an open-price product (price only). */
export function AmountDialog({
  open,
  onOpenChange,
  title,
  description,
  currency,
  withName,
  initialName = "",
  initialPrice = "",
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  currency: string;
  withName?: boolean;
  initialName?: string;
  initialPrice?: string;
  onSubmit: (price: string, name: string) => void;
}) {
  const [name, setName] = useState(initialName);
  const [price, setPrice] = useState(initialPrice);
  useEffect(() => {
    if (open) {
      setName(initialName);
      setPrice(initialPrice ? String(Number(initialPrice)) : "");
    }
  }, [open, initialName, initialPrice]);
  const valid = /^\d{1,7}(\.\d{1,2})?$/.test(price) && Number(price) > 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onSubmit(price, name.trim());
          }}
        >
          {withName && (
            <div className="space-y-1.5">
              <Label htmlFor="amount-name">What is it?</Label>
              <Input id="amount-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Quick sale" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="amount-price">Price</Label>
            <Input
              id="amount-price"
              autoFocus
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))}
              className="text-2xl font-bold tabular-nums"
              placeholder="0.00"
            />
            {valid && <p className="text-xs text-muted-foreground">{formatMinor(toMinor(price), currency)}</p>}
          </div>
          <Button type="submit" className="w-full" size="lg" disabled={!valid}>
            Add to sale
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NoteDialog({
  open,
  onOpenChange,
  name,
  notes,
  modifiers,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  name: string;
  notes: string | null;
  modifiers: string[];
  onSave: (notes: string | null, modifiers: string[]) => void;
}) {
  const [text, setText] = useState(notes ?? "");
  const [mods, setMods] = useState<string[]>(modifiers);
  useEffect(() => {
    if (open) {
      setText(notes ?? "");
      setMods(modifiers);
    }
  }, [open, notes, modifiers]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>Options print on the receipt and show on the kitchen ticket.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Options</Label>
            <TagInput value={mods} onChange={(v) => setMods(v.slice(0, 10))} placeholder="Oat milk, extra shot… (Enter)" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="line-note">Note</Label>
            <Input id="line-note" value={text} onChange={(e) => setText(e.target.value)} maxLength={140} placeholder="e.g. no sugar" />
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => onSave(text.trim() || null, mods)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function HoldDialog({
  open,
  onOpenChange,
  busy,
  onHold,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  busy: boolean;
  onHold: (label: string | null) => void;
}) {
  const [label, setLabel] = useState("");
  useEffect(() => {
    if (open) setLabel("");
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Put this sale on hold</DialogTitle>
          <DialogDescription>Serve the next customer; recall this one any time.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            onHold(label.trim() || null);
          }}
        >
          <Input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} placeholder="Name or description (optional)" aria-label="Hold label" />
          <Button type="submit" className="w-full" loading={busy}>
            Hold sale
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
