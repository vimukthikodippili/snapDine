"use client";

import type { FloorTable } from "@snapdine/types";
import {
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FormField,
  NativeSelect,
  TableStatusBadge,
  toast,
  type ColumnDef,
} from "@snapdine/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  Download,
  FileImage,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Trash2,
  UsersRound,
} from "lucide-react";
import { useMemo, useState } from "react";
import { AddTableDialog } from "@/components/tables/add-table-dialog";
import { QrDialog } from "@/components/tables/qr-dialog";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { downloadFile } from "@/lib/download";
import { assignable, memberName, useStaffOverview } from "@/lib/staff/use-staff";
import { FLOOR_KEY, upsertTable } from "@/lib/tables/floor-cache";

const dateFormat = (iso: string) => new Date(iso).toLocaleDateString([], { dateStyle: "medium" });

function useDownloads() {
  const { getAccessToken } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, path: string, name: string) => {
    setBusy(key);
    try {
      await downloadFile(path, await getAccessToken(), name);
    } catch (error) {
      toast.error("Download failed", { description: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

function AssignSectionDialog({
  open,
  onOpenChange,
  sections,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sections: string[];
}) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const staff = useStaffOverview();
  const [section, setSection] = useState("");
  const [waiterId, setWaiterId] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const tables = await authFetch<FloorTable[]>("/admin/tables/assignments", {
        method: "PUT",
        body: { section: section || null, waiterId: waiterId || null },
      });
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (all) =>
        tables.reduce((acc, t) => upsertTable(acc, t), all),
      );
      toast.success(
        `${tables.length} table${tables.length === 1 ? "" : "s"} ${waiterId ? "assigned" : "unassigned"}`,
      );
      onOpenChange(false);
    } catch (error) {
      toast.error("Couldn't assign the section", { description: errorMessage(error) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Assign a section</DialogTitle>
          <DialogDescription>Give every table in a section to one waiter. They&apos;ll see them under “My tables”.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField id="assign-section" label="Section">
            <NativeSelect value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">Main floor (no section)</option>
              {sections.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="assign-waiter-section" label="Waiter">
            <NativeSelect value={waiterId} onChange={(e) => setWaiterId(e.target.value)} disabled={staff.isPending}>
              <option value="">Nobody (unassign)</option>
              {assignable(staff.data?.members).map((m) => (
                <option key={m.id} value={m.id}>
                  {memberName(m)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving}>
            Assign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TablesManager({ tables, loading }: { tables: FloorTable[]; loading: boolean }) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const downloads = useDownloads();
  const [selected, setSelected] = useState<FloorTable[]>([]);
  const [editing, setEditing] = useState<FloorTable | null>(null);
  const [adding, setAdding] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [qrTable, setQrTable] = useState<FloorTable | null>(null);
  const [deleting, setDeleting] = useState<FloorTable | null>(null);
  const [deletePending, setDeletePending] = useState(false);

  const sections = useMemo(
    () => [...new Set(tables.map((t) => t.section).filter((s): s is string => !!s))].sort(),
    [tables],
  );

  const remove = async (table: FloorTable) => {
    setDeletePending(true);
    try {
      await authFetch(`/admin/tables/${table.id}`, { method: "DELETE" });
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (all) => all?.filter((t) => t.id !== table.id));
      toast.success(`Table ${table.label} deleted`);
      setDeleting(null);
    } catch (error) {
      toast.error(`Couldn't delete table ${table.label}`, { description: errorMessage(error) });
    } finally {
      setDeletePending(false);
    }
  };

  const columns = useMemo<ColumnDef<FloorTable, unknown>[]>(
    () => [
      {
        id: "label",
        header: "Table",
        accessorFn: (t) => t.label,
        sortingFn: (a, b) => a.original.label.localeCompare(b.original.label, undefined, { numeric: true }),
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.label}</p>
            <p className="text-xs text-muted-foreground">{row.original.section ?? "Main floor"}</p>
          </div>
        ),
      },
      { id: "capacity", header: "Seats", accessorFn: (t) => t.capacity, cell: ({ getValue }) => <span className="tabular-nums">{String(getValue())}</span> },
      {
        id: "waiter",
        header: "Waiter",
        accessorFn: (t) => t.assignedWaiter?.name ?? "",
        cell: ({ row }) =>
          row.original.assignedWaiter?.name ?? <span className="text-muted-foreground">Unassigned</span>,
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (t) => t.status,
        cell: ({ row }) => <TableStatusBadge status={row.original.status} size="sm" />,
      },
      {
        id: "qr",
        header: "QR code",
        accessorFn: (t) => t.qrIssuedAt ?? "",
        cell: ({ row }) =>
          row.original.qrIssuedAt ? (
            <span className="text-sm text-muted-foreground">Since {dateFormat(row.original.qrIssuedAt)}</span>
          ) : (
            <span className="text-sm font-medium text-tone-warning-foreground">Not issued</span>
          ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        size: 140,
        cell: ({ row }) => {
          const t = row.original;
          const key = `png-${t.id}`;
          return (
            <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              <Button
                variant="ghost"
                size="sm"
                loading={downloads.busy === key}
                disabled={!t.qrIssuedAt}
                onClick={() => downloads.run(key, `/admin/tables/${t.id}/qr?format=png&download=1`, `table-${t.label}-qr.png`)}
              >
                <Download /> QR
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-8" aria-label={`More actions for table ${t.label}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem
                    disabled={!t.qrIssuedAt}
                    onSelect={() => downloads.run(`svg-${t.id}`, `/admin/tables/${t.id}/qr?format=svg&download=1`, `table-${t.label}-qr.svg`)}
                  >
                    <FileImage /> Download SVG
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => downloads.run(`pdf-${t.id}`, `/admin/tables/qr.pdf?ids=${t.id}`, `table-${t.label}.pdf`)}>
                    <Printer /> Print table tent
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setQrTable(t)}>
                    <QrCode /> {t.qrIssuedAt ? "Regenerate code…" : "Create code"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setEditing(t)}>
                    <Pencil /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDeleting(t)} className="text-destructive focus:text-destructive">
                    <Trash2 /> Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [downloads],
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={tables}
        getRowId={(t) => t.id}
        loading={loading}
        selectable
        onSelectionChange={setSelected}
        searchPlaceholder="Search tables or sections…"
        initialSorting={[{ id: "label", desc: false }]}
        empty="No tables yet — add your first one."
        toolbar={
          <>
            {selected.length > 0 ? (
              <Button
                variant="outline"
                loading={downloads.busy === "pdf-selected"}
                onClick={() =>
                  downloads.run("pdf-selected", `/admin/tables/qr.pdf?ids=${selected.map((t) => t.id).join(",")}`, "table-qr-codes.pdf")
                }
              >
                <Printer /> Print {selected.length} selected
              </Button>
            ) : (
              <Button
                variant="outline"
                disabled={tables.length === 0}
                loading={downloads.busy === "pdf-all"}
                onClick={() => downloads.run("pdf-all", "/admin/tables/qr.pdf", "table-qr-codes.pdf")}
              >
                <Printer /> Print all QR codes
              </Button>
            )}
            <Button variant="outline" onClick={() => setAssigning(true)} disabled={tables.length === 0}>
              <UsersRound /> Assign section
            </Button>
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add table
            </Button>
          </>
        }
      />

      <AddTableDialog open={adding} onOpenChange={setAdding} sections={sections} />
      <AddTableDialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)} sections={sections} table={editing} />
      <AssignSectionDialog open={assigning} onOpenChange={setAssigning} sections={sections} />
      <QrDialog table={qrTable} onClose={() => setQrTable(null)} />
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title={`Delete table ${deleting.label}?`}
          description="Its QR code stops working immediately. Past orders keep their history. Only free tables with no open orders can be deleted."
          confirmLabel="Delete table"
          destructive
          loading={deletePending}
          onConfirm={() => remove(deleting)}
        />
      )}
    </>
  );
}
