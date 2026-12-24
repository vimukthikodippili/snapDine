"use client";

import type { SuperAdminRestaurantRow } from "@snapdine/types";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  Textarea,
} from "@snapdine/ui";
import { useEffect, useState } from "react";
import { EXTEND_TRIAL_MAX_DAYS } from "@snapdine/types";
import { ACTION_META, REASON_MAX, validateReason } from "@/lib/super-admin/console";
import { usePlans, useSupportAction, type SupportAction } from "@/lib/super-admin/use-super-admin";

/**
 * Confirm a support action. A reason is always required — it is stored in the
 * restaurant's billing audit log with the admin's name.
 */
export function SupportActionDialog({
  target,
  onClose,
}: {
  target: { row: SuperAdminRestaurantRow; action: SupportAction } | null;
  onClose: () => void;
}) {
  const mutation = useSupportAction();
  const plans = usePlans();
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("7");
  const [planId, setPlanId] = useState("");
  const [submitted, setSubmitted] = useState(false);

  // Fresh form each time the dialog opens.
  useEffect(() => {
    if (!target) return;
    setReason("");
    setDays("7");
    setPlanId("");
    setSubmitted(false);
    mutation.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  if (!target) return null;
  const meta = ACTION_META[target.action];
  const reasonError = validateReason(reason);
  const daysNum = Number(days);
  const daysError =
    target.action === "extend-trial" && (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > EXTEND_TRIAL_MAX_DAYS)
      ? `Between 1 and ${EXTEND_TRIAL_MAX_DAYS} days.`
      : null;
  const planError = target.action === "change-plan" && !planId ? "Choose a plan." : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (reasonError || daysError || planError) return;
    mutation.mutate(
      {
        id: target.row.id,
        action: target.action,
        reason: reason.trim(),
        ...(target.action === "extend-trial" ? { days: daysNum } : {}),
        ...(target.action === "change-plan" ? { planId } : {}),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !mutation.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <form onSubmit={submit} noValidate className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{meta.title(target.row.name)}</DialogTitle>
            <DialogDescription>{meta.description}</DialogDescription>
          </DialogHeader>

          {target.action === "extend-trial" && (
            <FormField id="extend-days" label="Days to add" error={submitted ? (daysError ?? undefined) : undefined}>
              <Input type="number" inputMode="numeric" min={1} max={EXTEND_TRIAL_MAX_DAYS} value={days} onChange={(e) => setDays(e.target.value)} />
            </FormField>
          )}
          {target.action === "change-plan" && (
            <FormField
              id="change-plan"
              label="New plan"
              hint={`Currently on ${target.row.plan.name}.`}
              error={submitted ? (planError ?? undefined) : undefined}
            >
              <NativeSelect value={planId} onChange={(e) => setPlanId(e.target.value)}>
                <option value="">Select a plan…</option>
                {(plans.data ?? [])
                  .filter((p) => p.id !== target.row.plan.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.maxTables} tables, {p.maxStaff} staff
                    </option>
                  ))}
              </NativeSelect>
            </FormField>
          )}
          <FormField
            id="support-reason"
            label="Reason (saved to the audit log)"
            hint={`${reason.trim().length}/${REASON_MAX}`}
            error={submitted ? (reasonError ?? undefined) : undefined}
          >
            <Textarea
              rows={3}
              value={reason}
              maxLength={REASON_MAX}
              autoFocus
              placeholder="e.g. Owner confirmed bank transfer — ticket #1234"
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" variant={meta.destructive ? "destructive" : "default"} loading={mutation.isPending}>
              {meta.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
