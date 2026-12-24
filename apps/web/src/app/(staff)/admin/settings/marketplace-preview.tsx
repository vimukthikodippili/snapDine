"use client";

import { Badge, formatMoney } from "@snapdine/ui";
import { Clock, MapPin, Phone } from "lucide-react";
import type { SettingsValues } from "./settings-schema";
import { toApiClose } from "./settings-schema";

// "Is it open right now?" in the restaurant's own time zone.
function openNow(values: SettingsValues): { open: boolean; label: string } {
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: values.timezone,
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(new Date())
        .map((p) => [p.type, p.value]),
    );
  } catch {
    return { open: false, label: "Set a valid time zone" };
  }
  const dayIndex = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  const today = values.openingHours.find((d) => d.dayOfWeek === dayIndex);
  if (!today || today.isClosed) return { open: false, label: "Closed today" };
  const now = Number(parts.hour) * 60 + Number(parts.minute);
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const close = toApiClose(today.closesAt);
  if (now < toMin(today.opensAt)) return { open: false, label: `Opens at ${today.opensAt}` };
  if (now >= toMin(close)) return { open: false, label: "Closed for today" };
  return { open: true, label: `Open · closes ${close === "24:00" ? "midnight" : close}` };
}

// What guests will see on the Marketplace (Module 7) — updates as you type.
export function MarketplacePreview({ values, logoUrl }: { values: SettingsValues; logoUrl: string | null }) {
  const status = openNow(values);
  const address = [values.addressLine1, values.city].filter(Boolean).join(", ");
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-soft">
      <div className="bg-brand-glow h-20" />
      <div className="-mt-10 space-y-4 p-5">
        <span className="flex size-16 items-center justify-center overflow-hidden rounded-2xl border-4 border-card bg-primary text-xl font-bold text-primary-foreground">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- storage URL or local preview
            <img src={logoUrl} alt="" className="size-full object-cover" />
          ) : (
            values.name?.[0]?.toUpperCase() ?? "?"
          )}
        </span>
        <div className="space-y-1">
          <h3 className="text-lg font-bold leading-tight">{values.name || "Your restaurant"}</h3>
          <Badge variant={status.open ? "success" : "neutral"} className="gap-1">
            <Clock className="size-3" aria-hidden /> {status.label}
          </Badge>
        </div>
        {values.cuisineTags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {values.cuisineTags.map((tag) => (
              <Badge key={tag} variant="secondary" className="capitalize">
                {tag}
              </Badge>
            ))}
          </div>
        )}
        {values.description && (
          <p className="line-clamp-3 text-sm text-muted-foreground">{values.description}</p>
        )}
        <div className="space-y-1.5 text-sm text-muted-foreground">
          {address && (
            <p className="flex items-start gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden /> {address}
            </p>
          )}
          {values.phone && (
            <p className="flex items-center gap-2">
              <Phone className="size-4 shrink-0" aria-hidden /> {values.phone}
            </p>
          )}
        </div>
        <p className="border-t pt-3 text-xs text-muted-foreground">
          Example bill on {formatMoney(1000, values.currency)}:{" "}
          {Number(values.taxRatePercent) > 0 && `+${values.taxRatePercent}% tax `}
          {Number(values.serviceChargePercent) > 0 && `+${values.serviceChargePercent}% service `}
          {values.tippingEnabled ? "· tips welcome" : "· no tipping"}
        </p>
      </div>
    </div>
  );
}
