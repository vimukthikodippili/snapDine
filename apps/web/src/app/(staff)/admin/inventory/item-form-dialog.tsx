"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  INVENTORY_LIMITS,
  InventoryItemType,
  InventoryUnit,
  UNIT_LABEL,
  type InventoryItemView,
  type SupplierView,
} from "@snapdine/types";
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
  cn,
} from "@snapdine/ui";
import { useEffect } from "react";
import { useForm, useWatch, type FieldPath } from "react-hook-form";
import { z } from "zod";
import { FormAlert } from "@/components/form-bits";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useInventoryAction } from "@/lib/inventory/use-inventory";

const qty = (label: string, { optional = false } = {}) =>
  z
    .string()
    .trim()
    .refine((v) => (optional && v === "") || /^\d{1,9}(\.\d{1,3})?$/.test(v), `${label}: use a number like 5 or 2.5`);

const schema = z
  .object({
    name: z.string().trim().min(1, "Give the item a name").max(INVENTORY_LIMITS.nameMax),
    type: z.nativeEnum(InventoryItemType),
    unit: z.nativeEnum(InventoryUnit),
    category: z.string().trim().max(INVENTORY_LIMITS.categoryMax),
    supplierId: z.string(),
    openingQty: qty("Opening stock", { optional: true }),
    reorderLevel: qty("Reorder level"),
    criticalLevel: qty("Critical level"),
    reorderToQty: qty("Order up to", { optional: true }),
    costPerUnit: z
      .string()
      .trim()
      .refine((v) => /^\d{1,8}(\.\d{1,4})?$/.test(v), "Use a price like 85 or 85.50"),
  })
  .superRefine((v, ctx) => {
    if (Number(v.criticalLevel) > Number(v.reorderLevel)) {
      ctx.addIssue({ code: "custom", path: ["criticalLevel"], message: "Critical must be at or below the reorder level" });
    }
    if (v.reorderToQty && Number(v.reorderToQty) <= Number(v.reorderLevel)) {
      ctx.addIssue({ code: "custom", path: ["reorderToQty"], message: "Order up to more than the reorder level" });
    }
  });
type Values = z.infer<typeof schema>;

const n = (v: string | null | undefined) => (v === null || v === undefined ? "" : String(Number(v)));
const defaults = (item: InventoryItemView | null): Values => ({
  name: item?.name ?? "",
  type: item?.type ?? InventoryItemType.INGREDIENT,
  unit: item?.unit ?? InventoryUnit.KG,
  category: item?.category ?? "",
  supplierId: item?.supplier?.id ?? "",
  openingQty: "",
  reorderLevel: item ? n(item.reorderLevel) : "",
  criticalLevel: item ? n(item.criticalLevel) : "",
  reorderToQty: n(item?.reorderToQty),
  costPerUnit: item ? n(item.costPerUnit) : "",
});

export type ItemFormState = { mode: "closed" } | { mode: "create" } | { mode: "edit"; item: InventoryItemView };

/** Add or edit a stock item: what it is, when to warn, what it costs. */
export function ItemFormDialog({
  state,
  suppliers,
  categories,
  onClose,
}: {
  state: ItemFormState;
  suppliers: SupplierView[];
  categories: string[];
  onClose: () => void;
}) {
  const item = state.mode === "edit" ? state.item : null;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults(null), mode: "onTouched" });
  const { register, handleSubmit, reset, setError, control, formState } = form;
  const { errors } = formState;
  const unit = useWatch({ control, name: "unit" });
  const type = useWatch({ control, name: "type" });
  const u = UNIT_LABEL[unit ?? InventoryUnit.KG];

  useEffect(() => {
    if (state.mode !== "closed") reset(defaults(item));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open only
  }, [state]);

  const save = useInventoryAction({ onSuccess: onClose });

  const onSubmit = handleSubmit((v) => {
    const body = {
      name: v.name,
      type: v.type,
      unit: v.unit,
      category: v.category || null,
      supplierId: v.supplierId || null,
      reorderLevel: v.reorderLevel,
      criticalLevel: v.criticalLevel,
      reorderToQty: v.reorderToQty || null,
      costPerUnit: v.costPerUnit,
      ...(item ? {} : { openingQty: v.openingQty || "0" }),
    };
    save.mutate(
      item
        ? { path: `/admin/inventory/items/${item.id}`, method: "PATCH", body, success: `${v.name} updated` }
        : { path: "/admin/inventory/items", method: "POST", body, success: `${v.name} added to inventory` },
      {
        onError: (error) => {
          if (error instanceof ApiError) {
            for (const [field, message] of Object.entries(error.fieldErrors())) {
              if (field in v) setError(field as FieldPath<Values>, { message });
            }
          }
        },
      },
    );
  });

  return (
    <Dialog open={state.mode !== "closed"} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{item ? `Edit ${item.name}` : "Add stock item"}</DialogTitle>
          <DialogDescription>
            {item ? "Change how this item is counted, priced and alerted on." : "An ingredient you cook with or a supply you use up (boxes, napkins…)."}
          </DialogDescription>
        </DialogHeader>
        <form id="inventory-item" onSubmit={onSubmit} noValidate className="space-y-5">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label="Item type">
            {[
              { value: InventoryItemType.INGREDIENT, label: "Ingredient" },
              { value: InventoryItemType.SUPPLY, label: "Supply" },
            ].map((o) => (
              <label
                key={o.value}
                className={cn(
                  "cursor-pointer rounded-lg py-2 text-center text-sm font-semibold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  type === o.value ? "bg-background shadow-sm" : "text-muted-foreground",
                )}
              >
                <input type="radio" value={o.value} className="sr-only" {...register("type")} />
                {o.label}
              </label>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <FormField id="inv-name" label="Name" error={errors.name?.message}>
              <Input placeholder={type === InventoryItemType.SUPPLY ? "Takeaway boxes" : "Basmati rice"} {...register("name")} />
            </FormField>
            <FormField
              id="inv-unit"
              label="Unit"
              error={errors.unit?.message}
              hint={item && item.usedInCount > 0 ? "Locked: used in recipes" : undefined}
            >
              {item && item.usedInCount > 0 ? (
                // Recipes are measured in this unit; changing it would silently rescale them.
                <Input readOnly value={UNIT_LABEL[item.unit]} className="bg-muted" />
              ) : (
                <NativeSelect {...register("unit")}>
                  {Object.values(InventoryUnit).map((x) => (
                    <option key={x} value={x}>
                      {UNIT_LABEL[x]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="inv-category" label="Category (optional)" error={errors.category?.message}>
              <Input list="inv-categories" placeholder="Dry store, Dairy…" {...register("category")} />
            </FormField>
            <datalist id="inv-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <FormField id="inv-supplier" label="Supplier (optional)">
              <NativeSelect {...register("supplierId")}>
                <option value="">No supplier</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>

          <fieldset className="space-y-3 rounded-xl border p-4">
            <legend className="px-1 text-sm font-semibold">Alerts & reordering</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField id="inv-reorder" label={`Reorder at (${u})`} error={errors.reorderLevel?.message} hint="Goes Low">
                <Input inputMode="decimal" placeholder="5" {...register("reorderLevel")} />
              </FormField>
              <FormField id="inv-critical" label={`Critical at (${u})`} error={errors.criticalLevel?.message} hint="Urgent alert">
                <Input inputMode="decimal" placeholder="2" {...register("criticalLevel")} />
              </FormField>
              <FormField id="inv-reorder-to" label={`Order up to (${u})`} error={errors.reorderToQty?.message} hint="Optional">
                <Input inputMode="decimal" placeholder="20" {...register("reorderToQty")} />
              </FormField>
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="inv-cost" label={`Cost per ${u}`} error={errors.costPerUnit?.message} hint="Used for food cost and stock value">
              <Input inputMode="decimal" placeholder="85.00" {...register("costPerUnit")} />
            </FormField>
            {!item && (
              <FormField id="inv-opening" label={`Stock now (${u})`} error={errors.openingQty?.message} hint="What's on the shelf today">
                <Input inputMode="decimal" placeholder="0" {...register("openingQty")} />
              </FormField>
            )}
          </div>

          {save.error && !(save.error instanceof ApiError && Object.keys(save.error.fieldErrors()).length) && (
            <FormAlert message={errorMessage(save.error)} />
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="inventory-item" loading={save.isPending}>
            {item ? "Save changes" : "Add item"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
