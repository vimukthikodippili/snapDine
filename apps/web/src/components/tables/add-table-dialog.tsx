"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { FloorTable } from "@snapdine/types";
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
  toast,
} from "@snapdine/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormAlert } from "@/components/form-bits";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { FLOOR_KEY, upsertTable } from "@/lib/tables/floor-cache";

const schema = z.object({
  label: z.string().trim().min(1, "Give the table a name, e.g. T1").max(40),
  capacity: z.coerce
    .number({ invalid_type_error: "Enter a number" })
    .int("Use a whole number")
    .min(1, "At least 1 seat")
    .max(50, "At most 50 seats"),
  section: z.string().trim().max(40).optional(),
});
type Values = z.infer<typeof schema>;

export function AddTableDialog({
  open,
  onOpenChange,
  sections,
  table,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Existing section names, offered as suggestions. */
  sections: string[];
  /** Edit this table instead of creating a new one. */
  table?: FloorTable | null;
}) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { label: "", capacity: 4, section: "" },
  });

  // Load the table being edited (or a blank form) whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (table) reset({ label: table.label, capacity: table.capacity, section: table.section ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, table]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const saved = await authFetch<FloorTable>(table ? `/admin/tables/${table.id}` : "/admin/tables", {
        method: table ? "PATCH" : "POST",
        body: table
          ? { ...values, section: values.section || null }
          : { ...values, section: values.section || undefined },
      });
      queryClient.setQueryData<FloorTable[]>(FLOOR_KEY, (tables) => upsertTable(tables, saved));
      toast.success(table ? `Table ${saved.label} updated` : `Table ${saved.label} added`, {
        description: table ? undefined : "Its QR code is ready to print.",
      });
      reset({ label: "", capacity: values.capacity, section: values.section });
      onOpenChange(false);
    } catch (error) {
      if (error instanceof ApiError && error.code === "VALIDATION_FAILED") {
        for (const [field, message] of Object.entries(error.fieldErrors())) {
          if (field === "label" || field === "capacity" || field === "section") {
            setError(field, { message });
          }
        }
        return;
      }
      setFormError(errorMessage(error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{table ? `Edit table ${table.label}` : "Add a table"}</DialogTitle>
          <DialogDescription>
            {table
              ? "Renaming a table doesn't change its QR code."
              : "Each table gets its own QR code that guests scan to order."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-[1fr_7rem]">
            <FormField id="table-label" label="Table name" error={errors.label?.message}>
              <Input placeholder="T1, Patio 2, Bar…" autoFocus {...register("label")} />
            </FormField>
            <FormField id="table-capacity" label="Seats" error={errors.capacity?.message}>
              <Input type="number" inputMode="numeric" min={1} max={50} {...register("capacity")} />
            </FormField>
          </div>
          <FormField
            id="table-section"
            label="Section"
            hint="Optional — groups tables on the floor plan, e.g. Patio."
            error={errors.section?.message}
          >
            <Input list="table-sections" placeholder="Main floor" {...register("section")} />
          </FormField>
          <datalist id="table-sections">
            {sections.map((section) => (
              <option key={section} value={section} />
            ))}
          </datalist>
          <FormAlert message={formError} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {table ? "Save changes" : "Add table"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
