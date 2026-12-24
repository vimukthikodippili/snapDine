"use client";

import type { FloorTable, StaffMember } from "@snapdine/types";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  groupBySection,
  toast,
} from "@snapdine/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { memberName, STAFF_KEY } from "@/lib/staff/use-staff";
import { FLOOR_KEY, upsertTable } from "@/lib/tables/floor-cache";

export function AssignTablesDialog({
  member,
  tables,
  onClose,
}: {
  member: StaffMember | null;
  tables: FloorTable[];
  onClose: () => void;
}) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const groups = useMemo(() => groupBySection(tables), [tables]);

  useEffect(() => {
    if (member) setSelected(new Set(tables.filter((t) => t.assignedWaiter?.id === member.id).map((t) => t.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member]);

  const toggle = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const save = async () => {
    if (!member) return;
    setSaving(true);
    try {
      const updated = await authFetch<FloorTable[]>(`/admin/staff/${member.id}/tables`, {
        method: "PUT",
        body: { tableIds: [...selected] },
      });
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (all) => updated.reduce((acc, t) => upsertTable(acc, t), all));
      void queryClient.invalidateQueries({ queryKey: STAFF_KEY });
      toast.success(`${memberName(member)} now has ${selected.size} table${selected.size === 1 ? "" : "s"}`);
      onClose();
    } catch (error) {
      toast.error("Couldn't save assignments", { description: errorMessage(error) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!member} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Tables for {member ? memberName(member) : ""}</DialogTitle>
          <DialogDescription>
            They&apos;ll see these under “My tables”. Choosing a table already assigned to someone else moves it.
          </DialogDescription>
        </DialogHeader>
        {tables.length === 0 ? (
          <p className="text-sm text-muted-foreground">Add tables first, then assign them here.</p>
        ) : (
          <div className="max-h-[55vh] space-y-5 overflow-y-auto pr-1">
            {groups.map(({ section, tables: inSection }) => {
              const ids = inSection.map((t) => t.id);
              const all = ids.every((id) => selected.has(id));
              const some = ids.some((id) => selected.has(id));
              return (
                <fieldset key={section} className="space-y-2">
                  <legend className="flex w-full items-center gap-2 text-sm font-semibold">
                    <Checkbox
                      checked={all ? true : some ? "indeterminate" : false}
                      onCheckedChange={(v) => toggle(ids, !!v)}
                      aria-label={`Select all in ${section}`}
                    />
                    {section}
                  </legend>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2">
                    {inSection.map((t) => {
                      const other = t.assignedWaiter && t.assignedWaiter.id !== member?.id ? t.assignedWaiter.name : null;
                      return (
                        <label
                          key={t.id}
                          className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
                          title={other ? `Currently ${other}'s` : undefined}
                        >
                          <Checkbox checked={selected.has(t.id)} onCheckedChange={(v) => toggle([t.id], !!v)} />
                          <span className="min-w-0">
                            <span className="block font-semibold">{t.label}</span>
                            {other && <span className="block truncate text-[11px] text-muted-foreground">{other}</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={tables.length === 0}>
            Save {selected.size} table{selected.size === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
