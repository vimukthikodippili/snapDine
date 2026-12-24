"use client";

import type { RestaurantSettings } from "@snapdine/types";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ImageUpload,
  Input,
  Label,
  Skeleton,
  Switch,
  cn,
} from "@snapdine/ui";
import { CheckCircle2, Circle, ExternalLink, LocateFixed, Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import { useImageUpload } from "@/lib/uploads/use-image-upload";
import type { SettingsValues } from "./settings-schema";

// Leaflet touches `window`: load the map in the browser only, and only here.
const LocationMap = dynamic(() => import("./location-map"), {
  ssr: false,
  loading: () => <Skeleton className="h-72 w-full rounded-xl" />,
});

const round = (n: number) => Math.round(n * 1e6) / 1e6;

function Ready({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className={cn("flex items-center gap-2 text-sm", ok ? "text-foreground" : "text-muted-foreground")}>
      {ok ? (
        <CheckCircle2 className="size-4 text-tone-success" aria-hidden />
      ) : (
        <Circle className="size-4" aria-hidden />
      )}
      {children}
      <span className="sr-only">{ok ? "— done" : "— to do"}</span>
    </li>
  );
}

/**
 * Module 7: how the restaurant appears on the public marketplace — the
 * listing switch, a hero photo and a map pin (for "near me" distances).
 * Everything else on the public page comes from the rest of these settings.
 */
export function MarketplaceCard({ settings }: { settings: RestaurantSettings }) {
  const { control, setValue, formState } = useFormContext<SettingsValues>();
  const [coverUrl, setCoverUrl] = useState<string | null>(settings.coverUrl);
  const coverUpload = useImageUpload("cover");
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [lat, lng, coverKey, listed, hours] = useWatch({
    control,
    name: ["latitude", "longitude", "coverKey", "marketplaceListed", "openingHours"],
  });
  const pin = lat !== null && lng !== null ? { lat, lng } : null;
  const setPin = (p: { lat: number; lng: number } | null) => {
    setValue("latitude", p ? round(p.lat) : null, { shouldDirty: true, shouldValidate: true });
    setValue("longitude", p ? round(p.lng) : null, { shouldDirty: true, shouldValidate: true });
  };

  const useDevice = () => {
    if (!("geolocation" in navigator)) return setGeoError("This browser can’t share a location.");
    setLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setPin({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      (err) => {
        setLocating(false);
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? "Location access is blocked — click the map to place the pin instead."
            : "Couldn’t get this device’s location — click the map instead.",
        );
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const readiness = {
    hasMenu: settings.marketplaceReadiness.hasMenu,
    hasLocation: !!pin,
    hasCover: !!coverKey,
    hasHours: hours?.some((d) => !d.isClosed) ?? false,
  };

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Marketplace</CardTitle>
          <CardDescription>
            Your public page on SnapDine — found by diners searching nearby. No extra setup: it uses this profile.
          </CardDescription>
        </div>
        <Button asChild variant="outline" size="sm" className="shrink-0">
          <a href={`/restaurants/${settings.slug}`} target="_blank" rel="noopener noreferrer">
            View page <ExternalLink />
          </a>
        </Button>
      </CardHeader>
      <CardContent className="space-y-6">
        <Controller
          control={control}
          name="marketplaceListed"
          render={({ field }) => (
            <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
              <div className="space-y-0.5">
                <Label htmlFor="listed">Show on the SnapDine marketplace</Label>
                <p className="text-sm text-muted-foreground">
                  {field.value
                    ? readiness.hasMenu
                      ? "Listed — diners can find you."
                      : "Will appear once you have at least one dish on the menu."
                    : "Hidden — your page and search listing are off."}
                </p>
              </div>
              <Switch id="listed" checked={field.value} onCheckedChange={field.onChange} />
            </div>
          )}
        />

        <ul className={cn("grid gap-2 sm:grid-cols-2", !listed && "opacity-60")} aria-label="Marketplace checklist">
          <Ready ok={readiness.hasMenu}>A dish on the menu (required)</Ready>
          <Ready ok={readiness.hasLocation}>Map pin — shows distance</Ready>
          <Ready ok={readiness.hasCover}>Cover photo — first impressions</Ready>
          <Ready ok={readiness.hasHours}>Opening hours — “open now”</Ready>
        </ul>

        <div className="space-y-2">
          <Label htmlFor="cover">Cover photo</Label>
          <p className="text-sm text-muted-foreground">A wide photo of your food or dining room (16:9 works best).</p>
          <ImageUpload
            id="cover"
            label="Cover photo"
            aspect="wide"
            value={coverUrl}
            uploading={coverUpload.uploading}
            progress={coverUpload.progress}
            error={coverUpload.error ?? formState.errors.coverKey?.message}
            onSelect={async (file) => {
              const uploaded = await coverUpload.upload(file);
              if (uploaded) {
                setValue("coverKey", uploaded.key, { shouldDirty: true });
                setCoverUrl(uploaded.url);
              }
            }}
            onRemove={() => {
              setValue("coverKey", null, { shouldDirty: true });
              setCoverUrl(null);
            }}
          />
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <Label>Location pin</Label>
              <p className="text-sm text-muted-foreground">Click the map or drag the pin to your front door.</p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" loading={locating} onClick={useDevice}>
                {!locating && <LocateFixed />} Use this device’s location
              </Button>
              {pin && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setPin(null)}>
                  <Trash2 /> Clear
                </Button>
              )}
            </div>
          </div>
          {geoError && <p className="text-sm text-tone-warning-foreground">{geoError}</p>}
          <LocationMap value={pin} onChange={setPin} />
          {/* Keyboard / screen-reader alternative to the map. */}
          <div className="grid grid-cols-2 gap-3">
            {(["latitude", "longitude"] as const).map((name) => (
              <div key={name} className="space-y-1">
                <Label htmlFor={name} className="text-xs capitalize">
                  {name}
                </Label>
                <Controller
                  control={control}
                  name={name}
                  render={({ field, fieldState }) => (
                    <>
                      <Input
                        id={name}
                        inputMode="decimal"
                        value={field.value ?? ""}
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          field.onChange(v === "" || Number.isNaN(Number(v)) ? null : Number(v));
                        }}
                        placeholder={name === "latitude" ? "19.0760" : "72.8777"}
                        aria-invalid={!!fieldState.error}
                      />
                      {fieldState.error && <p className="text-xs text-destructive">{fieldState.error.message}</p>}
                    </>
                  )}
                />
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
