"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ALLERGENS,
  MENU_LIMITS,
  TaxClass,
  UnavailableReason,
  type AdminMenuCategory,
  type AdminMenuItem,
} from "@snapdine/types";
import {
  Button,
  ConfirmDialog,
  FormField,
  ImageUpload,
  Input,
  Label,
  NativeSelect,
  PriceInput,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Switch,
  Textarea,
  cn,
  toast,
} from "@snapdine/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Archive } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useForm, useWatch, type FieldPath } from "react-hook-form";
import { z } from "zod";
import { FormAlert } from "@/components/form-bits";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { MENU_KEY, upsertItem, useMenuActions } from "@/lib/menu/use-admin-menu";
import { useImageUpload } from "@/lib/uploads/use-image-upload";
import { TrackingSection } from "./tracking-section";

const schema = z.object({
  name: z.string().trim().min(1, "Give the dish a name").max(MENU_LIMITS.nameMax),
  price: z
    .string()
    .trim()
    .min(1, "Enter a price")
    .regex(/^\d{1,7}(\.\d{1,2})?$/, "Use a price like 249 or 249.50")
    .refine((v) => Number(v) > 0, "Price must be more than 0")
    .refine((v) => Number(v) <= MENU_LIMITS.priceMax, "That price is too high"),
  description: z.string().trim().max(MENU_LIMITS.descriptionMax),
  categoryId: z.string(),
  photoKey: z.string().nullable(),
  isVegetarian: z.boolean(),
  allergens: z.array(z.string()),
  isAvailable: z.boolean(),
  // Selling at the register (Module 11)
  barcode: z
    .string()
    .trim()
    .regex(/^([A-Za-z0-9-]{3,32})?$/, "3–32 letters, digits or -"),
  sku: z.string().trim().max(40),
  taxClass: z.nativeEnum(TaxClass),
  isRetailProduct: z.boolean(),
  quickKey: z.boolean(),
  openPrice: z.boolean(),
});
type Values = z.infer<typeof schema>;

const defaults = (item: AdminMenuItem | null, categoryId: string | null): Values => ({
  name: item?.name ?? "",
  price: item?.price ?? "",
  description: item?.description ?? "",
  categoryId: item?.categoryId ?? categoryId ?? "",
  photoKey: item?.photoKey ?? null,
  isVegetarian: item?.isVegetarian ?? false,
  allergens: item?.allergens ?? [],
  isAvailable: item?.isAvailable ?? true,
  barcode: item?.barcode ?? "",
  sku: item?.sku ?? "",
  taxClass: item?.taxClass ?? TaxClass.STANDARD,
  isRetailProduct: item?.isRetailProduct ?? false,
  quickKey: item?.quickKey ?? false,
  openPrice: item?.openPrice ?? false,
});

export type DrawerState =
  | { mode: "closed" }
  | { mode: "create"; categoryId: string | null }
  | { mode: "edit"; item: AdminMenuItem };

export function ItemDrawer({
  state,
  categories,
  currency,
  onClose,
}: {
  state: DrawerState;
  categories: AdminMenuCategory[];
  currency: string;
  onClose: () => void;
}) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const { archiveItem } = useMenuActions();
  const photo = useImageUpload("menu-item");
  const item = state.mode === "edit" ? state.item : null;
  const [photoUrl, setPhotoUrl] = useState<string | null>(item?.photoUrl ?? null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: defaults(null, null),
    mode: "onTouched",
  });
  const { register, control, handleSubmit, reset, setValue, setError, formState } = form;
  const { errors, isDirty, isSubmitting } = formState;
  const description = useWatch({ control, name: "description" }) ?? "";

  // Load the item (or a blank form) each time the drawer opens.
  useEffect(() => {
    if (state.mode === "closed") return;
    reset(defaults(item, state.mode === "create" ? state.categoryId : null));
    setPhotoUrl(item?.photoUrl ?? null);
    setFormError(null);
    photo.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const requestClose = () => (isDirty ? setConfirmDiscard(true) : onClose());

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const body = {
      ...values,
      categoryId: values.categoryId || null,
      description: values.description || null,
      barcode: values.barcode || null,
      sku: values.sku || null,
      price: Number(values.price).toFixed(2),
    };
    try {
      const saved = await authFetch<AdminMenuItem>(
        item ? `/admin/menu/items/${item.id}` : "/admin/menu/items",
        { method: item ? "PATCH" : "POST", body },
      );
      queryClient.setQueryData(MENU_KEY, (menu: Parameters<typeof upsertItem>[0] | undefined) =>
        menu ? upsertItem(menu, saved) : menu,
      );
      toast.success(item ? `${saved.name} updated` : `${saved.name} added to the menu`);
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.details.length) {
        for (const [field, message] of Object.entries(error.fieldErrors())) {
          setError(field as FieldPath<Values>, { message });
        }
      }
      setFormError(errorMessage(error));
    }
  });

  return (
    <>
      <Sheet open={state.mode !== "closed"} onOpenChange={(open) => !open && requestClose()}>
        <SheetContent className="sm:w-[34rem]" onEscapeKeyDown={(e) => { if (isDirty) { e.preventDefault(); setConfirmDiscard(true); } }}>
          <SheetHeader>
            <SheetTitle>{item ? `Edit ${item.name}` : "New menu item"}</SheetTitle>
            <SheetDescription>Changes appear on the guest menu as soon as you save.</SheetDescription>
          </SheetHeader>
          <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
            <SheetBody className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="item-photo">Photo</Label>
                <ImageUpload
                  id="item-photo"
                  label="Photo"
                  value={photoUrl}
                  uploading={photo.uploading}
                  progress={photo.progress}
                  error={photo.error ?? errors.photoKey?.message}
                  onSelect={async (file) => {
                    const uploaded = await photo.upload(file);
                    if (uploaded) {
                      setValue("photoKey", uploaded.key, { shouldDirty: true });
                      setPhotoUrl(uploaded.url);
                    }
                  }}
                  onRemove={() => {
                    setValue("photoKey", null, { shouldDirty: true });
                    setPhotoUrl(null);
                  }}
                />
              </div>

              <div className="grid gap-5 sm:grid-cols-[1fr_10rem]">
                <FormField id="item-name" label="Name" error={errors.name?.message}>
                  <Input placeholder="Margherita pizza" {...register("name")} />
                </FormField>
                <FormField id="item-price" label="Price" error={errors.price?.message}>
                  <Controller
                    control={control}
                    name="price"
                    render={({ field }) => (
                      <PriceInput
                        currency={currency}
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        placeholder="0.00"
                      />
                    )}
                  />
                </FormField>
              </div>

              <FormField
                id="item-description"
                label="Description"
                hint={`${description.length}/${MENU_LIMITS.descriptionMax} · Optional — ingredients, portion, spice level.`}
                error={errors.description?.message}
              >
                <Textarea rows={3} maxLength={MENU_LIMITS.descriptionMax} {...register("description")} />
              </FormField>

              <FormField id="item-category" label="Category" error={errors.categoryId?.message}>
                <NativeSelect {...register("categoryId")}>
                  <option value="">No category</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>

              <div className="grid gap-3 sm:grid-cols-2">
                <Controller
                  control={control}
                  name="isAvailable"
                  render={({ field }) => (
                    <label className="flex items-center justify-between gap-3 rounded-lg border p-3.5 text-sm font-medium">
                      In stock
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </label>
                  )}
                />
                <Controller
                  control={control}
                  name="isVegetarian"
                  render={({ field }) => (
                    <label className="flex items-center justify-between gap-3 rounded-lg border p-3.5 text-sm font-medium">
                      Vegetarian
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </label>
                  )}
                />
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Allergens</legend>
                <Controller
                  control={control}
                  name="allergens"
                  render={({ field }) => (
                    <div className="flex flex-wrap gap-2">
                      {ALLERGENS.map((allergen) => {
                        const on = field.value.includes(allergen);
                        return (
                          <button
                            key={allergen}
                            type="button"
                            aria-pressed={on}
                            onClick={() =>
                              field.onChange(on ? field.value.filter((a) => a !== allergen) : [...field.value, allergen])
                            }
                            className={cn(
                              "rounded-full border px-3 py-1.5 text-sm font-medium capitalize transition-colors",
                              on
                                ? "border-tone-warning bg-tone-warning-subtle text-tone-warning-foreground"
                                : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                            )}
                          >
                            {allergen.replace("-", " ")}
                          </button>
                        );
                      })}
                    </div>
                  )}
                />
              </fieldset>

              <details className="group rounded-lg border" open={!!item && (item.isRetailProduct || !!item.barcode || item.quickKey || item.openPrice || item.taxClass !== TaxClass.STANDARD)}>
                <summary className="cursor-pointer select-none px-3.5 py-3 text-sm font-medium">
                  Selling at the register
                  <span className="ml-2 font-normal text-muted-foreground">Barcode, tax, quick key</span>
                </summary>
                <div className="space-y-4 border-t p-3.5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField id="item-barcode" label="Barcode" error={errors.barcode?.message}>
                      <Input id="item-barcode" {...register("barcode")} inputMode="numeric" autoComplete="off" placeholder="Scan or type" />
                    </FormField>
                    <FormField id="item-sku" label="SKU" error={errors.sku?.message}>
                      <Input id="item-sku" {...register("sku")} maxLength={40} autoComplete="off" />
                    </FormField>
                  </div>
                  <FormField id="item-tax" label="Tax" error={errors.taxClass?.message}>
                    <NativeSelect id="item-tax" {...register("taxClass")}>
                      <option value={TaxClass.STANDARD}>Standard rate (from Settings)</option>
                      <option value={TaxClass.EXEMPT}>Tax exempt</option>
                    </NativeSelect>
                  </FormField>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {(
                      [
                        ["isRetailProduct", "Retail product", "Never goes to the kitchen"],
                        ["quickKey", "Quick key", "Pinned on the register"],
                        ["openPrice", "Open price", "Cashier types the price"],
                      ] as const
                    ).map(([name, label, hint]) => (
                      <Controller
                        key={name}
                        control={control}
                        name={name}
                        render={({ field }) => (
                          <label className="flex items-start justify-between gap-2 rounded-lg border p-3 text-sm">
                            <span>
                              <span className="block font-medium">{label}</span>
                              <span className="block text-xs text-muted-foreground">{hint}</span>
                            </span>
                            <Switch checked={field.value} onCheckedChange={field.onChange} />
                          </label>
                        )}
                      />
                    ))}
                  </div>
                </div>
              </details>

              {item?.unavailableReason === UnavailableReason.AUTO_OUT_OF_STOCK && (
                <p className="rounded-lg bg-tone-warning-subtle px-3 py-2 text-sm text-tone-warning-foreground">
                  Sold out automatically — an ingredient ran out. It comes back on its own when you restock.
                </p>
              )}

              {item && <TrackingSection item={item} currency={currency} />}

              <FormAlert message={formError} />
            </SheetBody>

            <div className="flex items-center justify-between gap-2 border-t px-6 py-4">
              {item ? (
                <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirmArchive(true)}>
                  <Archive /> Archive
                </Button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={requestClose} disabled={isSubmitting}>
                  Cancel
                </Button>
                <Button type="submit" loading={isSubmitting} disabled={photo.uploading}>
                  {item ? "Save changes" : "Add item"}
                </Button>
              </div>
            </div>
          </form>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Discard your changes?"
        description="Your edits to this item haven't been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
      {item && (
        <ConfirmDialog
          open={confirmArchive}
          onOpenChange={setConfirmArchive}
          title={`Archive ${item.name}?`}
          description="It disappears from the menu straight away. Past orders and reports keep it, and you can restore it later."
          confirmLabel="Archive item"
          destructive
          loading={archiveItem.isPending}
          onConfirm={() =>
            archiveItem.mutate(item, {
              onSettled: () => setConfirmArchive(false),
              onSuccess: () => onClose(),
            })
          }
        />
      )}
    </>
  );
}
