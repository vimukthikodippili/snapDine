"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { SUPPORTED_CURRENCIES, type RestaurantSettings } from "@snapdine/types";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FormField,
  ImageUpload,
  Input,
  Label,
  NativeSelect,
  PageHeader,
  Switch,
  TagInput,
  Textarea,
  toast,
} from "@snapdine/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Controller, FormProvider, useForm, useWatch, type FieldPath } from "react-hook-form";
import { RESTAURANT_KEY } from "@/components/staff/admin-sidebar";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useImageUpload } from "@/lib/uploads/use-image-upload";
import { MarketplaceCard } from "./marketplace-card";
import { StockAlertPreferences } from "./stock-alert-preferences";
import { MarketplacePreview } from "./marketplace-preview";
import { OpeningHoursEditor } from "./opening-hours-editor";
import { settingsSchema, toFormValues, toPayload, type SettingsValues } from "./settings-schema";

function SwitchRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

export function SettingsForm({ settings }: { settings: RestaurantSettings }) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const logoUpload = useImageUpload("logo");
  const [logoUrl, setLogoUrl] = useState<string | null>(settings.logoUrl);

  const form = useForm<SettingsValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: toFormValues(settings),
    mode: "onTouched",
  });
  const { register, control, handleSubmit, reset, setError, setValue, formState } = form;
  const { errors, isDirty, isSubmitting } = formState;
  const values = useWatch({ control }) as SettingsValues;
  const description = values.description ?? "";

  const timeZones = useMemo(() => {
    try {
      return Intl.supportedValuesOf("timeZone");
    } catch {
      return [];
    }
  }, []);

  // Warn before closing/reloading the tab with unsaved changes.
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  const onSubmit = handleSubmit(async (formValues) => {
    try {
      const saved = await authFetch<RestaurantSettings>("/admin/restaurant", {
        method: "PATCH",
        body: toPayload(formValues),
      });
      queryClient.setQueryData(RESTAURANT_KEY, saved);
      reset(toFormValues(saved));
      setLogoUrl(saved.logoUrl);
      toast.success("Settings saved");
    } catch (error) {
      if (error instanceof ApiError && error.details.length) {
        for (const [field, message] of Object.entries(error.fieldErrors())) {
          setError(field as FieldPath<SettingsValues>, { message });
        }
        toast.error("Some settings need your attention", { description: error.message });
        return;
      }
      toast.error("Couldn't save settings", { description: errorMessage(error) });
    }
  });

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className="space-y-6 pb-24">
        <PageHeader
          title="Settings"
          description="Your restaurant's profile, hours and charges. This is what guests see on the marketplace."
        />

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Profile</CardTitle>
                <CardDescription>How your restaurant appears to guests.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex flex-col gap-5 sm:flex-row">
                  <div className="space-y-2">
                    <Label htmlFor="logo">Logo</Label>
                    <ImageUpload
                      id="logo"
                      label="Logo"
                      aspect="square"
                      value={logoUrl}
                      uploading={logoUpload.uploading}
                      progress={logoUpload.progress}
                      error={logoUpload.error ?? errors.logoKey?.message}
                      onSelect={async (file) => {
                        const uploaded = await logoUpload.upload(file);
                        if (uploaded) {
                          setValue("logoKey", uploaded.key, { shouldDirty: true });
                          setLogoUrl(uploaded.url);
                        }
                      }}
                      onRemove={() => {
                        setValue("logoKey", null, { shouldDirty: true });
                        setLogoUrl(null);
                      }}
                    />
                  </div>
                  <div className="flex-1 space-y-5">
                    <FormField id="name" label="Restaurant name" error={errors.name?.message}>
                      <Input autoComplete="organization" {...register("name")} />
                    </FormField>
                    <FormField id="cuisine" label="Cuisine" hint="Press Enter after each, e.g. italian, pizza" error={errors.cuisineTags?.message}>
                      <Controller
                        control={control}
                        name="cuisineTags"
                        render={({ field }) => <TagInput value={field.value} onChange={field.onChange} />}
                      />
                    </FormField>
                  </div>
                </div>
                <FormField
                  id="description"
                  label="Description"
                  hint={`${description.length}/500 · A sentence or two about your food and vibe.`}
                  error={errors.description?.message}
                >
                  <Textarea rows={3} maxLength={500} {...register("description")} />
                </FormField>
              </CardContent>
            </Card>

            <MarketplaceCard settings={settings} />

            <Card>
              <CardHeader>
                <CardTitle>Contact & location</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-5 sm:grid-cols-2">
                <FormField id="phone" label="Phone" error={errors.phone?.message} className="sm:col-span-2">
                  <Input type="tel" autoComplete="tel" placeholder="+91 98765 43210" {...register("phone")} />
                </FormField>
                <FormField id="address1" label="Street address" error={errors.addressLine1?.message} className="sm:col-span-2">
                  <Input autoComplete="address-line1" {...register("addressLine1")} />
                </FormField>
                <FormField id="address2" label="Address line 2" hint="Optional" error={errors.addressLine2?.message} className="sm:col-span-2">
                  <Input autoComplete="address-line2" {...register("addressLine2")} />
                </FormField>
                <FormField id="city" label="City" error={errors.city?.message}>
                  <Input autoComplete="address-level2" {...register("city")} />
                </FormField>
                <FormField id="state" label="State / region" hint="Optional" error={errors.state?.message}>
                  <Input autoComplete="address-level1" {...register("state")} />
                </FormField>
                <FormField id="postal" label="Postal code" hint="Optional" error={errors.postalCode?.message}>
                  <Input autoComplete="postal-code" {...register("postalCode")} />
                </FormField>
                <FormField id="country" label="Country code" error={errors.country?.message}>
                  <Input maxLength={2} className="uppercase" autoComplete="country" {...register("country")} />
                </FormField>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Opening hours</CardTitle>
                <CardDescription>Shown on your marketplace page as open / closed.</CardDescription>
              </CardHeader>
              <CardContent>
                <OpeningHoursEditor />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Charges & service</CardTitle>
                <CardDescription>Applied to every bill.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <FormField id="timezone" label="Time zone" error={errors.timezone?.message}>
                    <Input list="timezones" {...register("timezone")} />
                  </FormField>
                  <datalist id="timezones">
                    {timeZones.map((tz) => (
                      <option key={tz} value={tz} />
                    ))}
                  </datalist>
                  <FormField id="currency" label="Currency" error={errors.currency?.message}>
                    <NativeSelect {...register("currency")}>
                      {SUPPORTED_CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                  <FormField id="tax" label="Tax rate (%)" error={errors.taxRatePercent?.message}>
                    <Input inputMode="decimal" {...register("taxRatePercent")} />
                  </FormField>
                  <FormField id="service" label="Service charge (%)" hint="0 for none" error={errors.serviceChargePercent?.message}>
                    <Input inputMode="decimal" {...register("serviceChargePercent")} />
                  </FormField>
                </div>
                <Controller
                  control={control}
                  name="tippingEnabled"
                  render={({ field }) => (
                    <SwitchRow
                      id="tipping"
                      label="Tipping"
                      description="Let guests add a tip when they pay."
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
                <Controller
                  control={control}
                  name="hasWaiterService"
                  render={({ field }) => (
                    <SwitchRow
                      id="waiter-service"
                      label="Table service"
                      description="Waiters bring food to tables. Turn off for counter pickup."
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Stock on the menu</CardTitle>
                <CardDescription>How guests see dishes that run out while you track inventory.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <Controller
                  control={control}
                  name="soldOutDisplay"
                  render={({ field }) => (
                    <SwitchRow
                      id="sold-out-display"
                      label="Show sold-out dishes greyed out"
                      description="Guests see what's normally on offer, marked “Sold out”. Off: they disappear until restocked."
                      checked={field.value === "SHOW"}
                      onCheckedChange={(on) => field.onChange(on ? "SHOW" : "HIDE")}
                    />
                  )}
                />
                <FormField
                  id="low-portions"
                  label="“Only N left” from"
                  hint="Guests see the count when this many portions or fewer remain. 0 never shows it."
                  error={errors.lowPortionsThreshold?.message}
                  className="max-w-xs"
                >
                  <Input inputMode="numeric" {...register("lowPortionsThreshold")} />
                </FormField>
              </CardContent>
            </Card>

            <StockAlertPreferences />
          </div>

          <aside className="space-y-3 xl:sticky xl:top-8 xl:self-start">
            <p className="text-sm font-semibold text-muted-foreground">Marketplace preview</p>
            <MarketplacePreview values={values} logoUrl={logoUrl} />
          </aside>
        </div>

        {/* Save bar: only when there's something to save. */}
        {isDirty && (
          <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur animate-fade-in-up lg:left-[var(--sidebar-width,16rem)]">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-8">
              <p className="text-sm font-medium">You have unsaved changes</p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSubmitting}
                  onClick={() => {
                    reset();
                    setLogoUrl(settings.logoUrl);
                  }}
                >
                  Discard
                </Button>
                <Button type="submit" loading={isSubmitting || logoUpload.uploading}>
                  Save changes
                </Button>
              </div>
            </div>
          </div>
        )}
      </form>
    </FormProvider>
  );
}
