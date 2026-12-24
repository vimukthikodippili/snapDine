"use client";

import type { SupplierView } from "@snapdine/types";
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
  FormField,
  Input,
  Textarea,
  type ColumnDef,
} from "@snapdine/ui";
import { Archive, Mail, Pencil, Phone, Plus, Truck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { FormAlert } from "@/components/form-bits";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useInventoryAction, useSuppliers } from "@/lib/inventory/use-inventory";

type FormState = { mode: "closed" } | { mode: "create" } | { mode: "edit"; supplier: SupplierView };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Who you buy from — so the shopping list groups itself and you can call in one tap. */
export function SuppliersTab() {
  const suppliers = useSuppliers();
  const [form, setForm] = useState<FormState>({ mode: "closed" });
  const [archiving, setArchiving] = useState<SupplierView | null>(null);
  const archive = useInventoryAction({ onSuccess: () => setArchiving(null) });

  const columns = useMemo<ColumnDef<SupplierView, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Supplier",
        accessorFn: (s) => `${s.name} ${s.notes ?? ""}`,
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.name}</p>
            {row.original.notes && <p className="line-clamp-1 text-xs text-muted-foreground">{row.original.notes}</p>}
          </div>
        ),
      },
      {
        id: "contact",
        header: "Contact",
        accessorFn: (s) => `${s.phone ?? ""} ${s.email ?? ""}`,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-col gap-0.5 text-sm" onClick={(e) => e.stopPropagation()}>
            {row.original.phone && (
              <a href={`tel:${row.original.phone}`} className="inline-flex items-center gap-1.5 hover:text-primary">
                <Phone className="size-3.5 text-muted-foreground" aria-hidden /> {row.original.phone}
              </a>
            )}
            {row.original.email && (
              <a href={`mailto:${row.original.email}`} className="inline-flex items-center gap-1.5 hover:text-primary">
                <Mail className="size-3.5 text-muted-foreground" aria-hidden /> {row.original.email}
              </a>
            )}
            {!row.original.phone && !row.original.email && <span className="text-muted-foreground">—</span>}
          </div>
        ),
      },
      {
        id: "items",
        header: "Items",
        accessorFn: (s) => s.itemCount,
        cell: ({ row }) => <span className="tabular-nums">{row.original.itemCount}</span>,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex justify-end gap-1">
            <Button size="sm" variant="ghost" onClick={() => setForm({ mode: "edit", supplier: row.original })}>
              <Pencil /> Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => setArchiving(row.original)}
              aria-label={`Archive ${row.original.name}`}
            >
              <Archive />
            </Button>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={() => setForm({ mode: "create" })}>
          <Plus /> Add supplier
        </Button>
      </div>
      {suppliers.isError ? (
        <p className="text-sm text-destructive">{errorMessage(suppliers.error)}</p>
      ) : (
        <DataTable
          columns={columns}
          data={suppliers.data ?? []}
          getRowId={(s) => s.id}
          loading={suppliers.isPending}
          searchPlaceholder="Search suppliers…"
          initialSorting={[{ id: "name", desc: false }]}
          empty={
            <span className="inline-flex flex-col items-center gap-3">
              <Truck className="size-6 text-muted-foreground" aria-hidden />
              No suppliers yet. Add who you buy from to group your shopping list.
              <Button size="sm" onClick={() => setForm({ mode: "create" })}>
                <Plus /> Add a supplier
              </Button>
            </span>
          }
        />
      )}

      <SupplierDialog state={form} onClose={() => setForm({ mode: "closed" })} />

      {archiving && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setArchiving(null)}
          title={`Archive ${archiving.name}?`}
          description={
            archiving.itemCount > 0
              ? `${archiving.itemCount} item${archiving.itemCount === 1 ? "" : "s"} will no longer be linked to this supplier. Stock and history are kept.`
              : "They're removed from your supplier list. Past history is kept."
          }
          confirmLabel="Archive supplier"
          destructive
          loading={archive.isPending}
          onConfirm={() =>
            archive.mutate({
              path: `/admin/inventory/suppliers/${archiving.id}`,
              method: "DELETE",
              success: `${archiving.name} archived`,
            })
          }
        />
      )}
    </div>
  );
}

function SupplierDialog({ state, onClose }: { state: FormState; onClose: () => void }) {
  const supplier = state.mode === "edit" ? state.supplier : null;
  const [values, setValues] = useState({ name: "", phone: "", email: "", notes: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useInventoryAction({ onSuccess: onClose });

  useEffect(() => {
    if (state.mode === "closed") return;
    setValues({
      name: supplier?.name ?? "",
      phone: supplier?.phone ?? "",
      email: supplier?.email ?? "",
      notes: supplier?.notes ?? "",
    });
    setErrors({});
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open only
  }, [state]);

  const set = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues({ ...values, [key]: e.target.value });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!values.name.trim()) next.name = "Give the supplier a name";
    if (values.email.trim() && !EMAIL.test(values.email.trim())) next.email = "That email doesn't look right";
    if (values.phone.trim() && !/^[+\d][\d\s-]{5,19}$/.test(values.phone.trim())) next.phone = "Use digits, spaces or dashes";
    setErrors(next);
    if (Object.keys(next).length) return;
    const body = {
      name: values.name.trim(),
      phone: values.phone.trim() || null,
      email: values.email.trim() || null,
      notes: values.notes.trim() || null,
    };
    save.mutate(
      supplier
        ? { path: `/admin/inventory/suppliers/${supplier.id}`, method: "PATCH", body, success: `${body.name} updated` }
        : { path: "/admin/inventory/suppliers", method: "POST", body, success: `${body.name} added` },
      { onError: (error) => error instanceof ApiError && setErrors(error.fieldErrors()) },
    );
  };

  const fieldErrorShown = save.error instanceof ApiError && Object.keys(save.error.fieldErrors()).length > 0;

  return (
    <Dialog open={state.mode !== "closed"} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{supplier ? `Edit ${supplier.name}` : "Add supplier"}</DialogTitle>
          <DialogDescription>Contact details show on the shopping list for one-tap ordering.</DialogDescription>
        </DialogHeader>
        <form id="supplier-form" onSubmit={submit} noValidate className="space-y-4">
          <FormField id="sup-name" label="Name" error={errors.name}>
            <Input value={values.name} onChange={set("name")} placeholder="Fresh Farms Wholesale" maxLength={80} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="sup-phone" label="Phone (optional)" error={errors.phone}>
              <Input type="tel" value={values.phone} onChange={set("phone")} placeholder="98765 43210" />
            </FormField>
            <FormField id="sup-email" label="Email (optional)" error={errors.email}>
              <Input type="email" value={values.email} onChange={set("email")} placeholder="orders@supplier.in" />
            </FormField>
          </div>
          <FormField id="sup-notes" label="Notes (optional)" hint="Delivery days, minimum order, account number…">
            <Textarea rows={2} value={values.notes} onChange={set("notes")} maxLength={500} />
          </FormField>
          {save.error && !fieldErrorShown && <FormAlert message={errorMessage(save.error)} />}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="supplier-form" loading={save.isPending}>
            {supplier ? "Save" : "Add supplier"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
