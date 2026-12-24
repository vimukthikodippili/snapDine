import { SUPPORTED_CURRENCIES, type RestaurantSettings } from "@snapdine/types";
import { z } from "zod";

const percent = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,2}(\.\d{1,2})?$/, "Use a number like 5 or 12.5")
    .refine((v) => Number(v) <= max, `At most ${max}%`);

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

// The <input type="time"> can't show "24:00"; midnight is entered as 00:00
// and mapped to the API's "24:00" convention when it's a closing time.
export const toApiClose = (hhmm: string) => (hhmm === "00:00" ? "24:00" : hhmm);
export const fromApiClose = (hhmm: string) => (hhmm === "24:00" ? "00:00" : hhmm);

const day = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    opensAt: z.string().regex(/^\d{2}:\d{2}$/, "Pick a time"),
    closesAt: z.string().regex(/^\d{2}:\d{2}$/, "Pick a time"),
    isClosed: z.boolean(),
  })
  .refine(
    // minutes("24:00") = 1440, so a midnight close is after any opening.
    (d) => d.isClosed || minutes(d.opensAt) < minutes(toApiClose(d.closesAt)),
    { message: "Closing time must be after opening time", path: ["closesAt"] },
  );

// Mirrors UpdateRestaurantDto so most errors are caught before a request.
export const settingsSchema = z
  .object({
  name: z.string().trim().min(1, "Enter your restaurant's name").max(100),
  description: z.string().trim().max(500, "Keep it under 500 characters"),
  logoKey: z.string().nullable(),
  cuisineTags: z.array(z.string()).max(10),
  phone: z
    .string()
    .trim()
    .refine((v) => v === "" || /^\+?[0-9 ()-]{6,20}$/.test(v), "Enter a valid phone number"),
  addressLine1: z.string().trim().min(1, "Enter the street address").max(200),
  addressLine2: z.string().trim().max(200),
  city: z.string().trim().min(1, "Enter the city").max(100),
  state: z.string().trim().max(100),
  postalCode: z.string().trim().max(20),
  country: z.string().trim().regex(/^[A-Za-z]{2}$/, "Use a 2-letter country code, e.g. IN"),
  timezone: z.string().min(1, "Choose a time zone"),
  currency: z.enum(SUPPORTED_CURRENCIES),
  taxRatePercent: percent(30),
  serviceChargePercent: percent(25),
  tippingEnabled: z.boolean(),
  hasWaiterService: z.boolean(),
  openingHours: z.array(day).length(7),
  // Module 7: marketplace
  coverKey: z.string().nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  marketplaceListed: z.boolean(),
  // Module 10: inventory on the guest menu
  soldOutDisplay: z.enum(["SHOW", "HIDE"]),
  lowPortionsThreshold: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, "Use a whole number")
    .refine((v) => Number(v) <= 100, "At most 100"),
})
  .refine((v) => (v.latitude === null) === (v.longitude === null), {
    message: "Set both latitude and longitude, or clear the pin",
    path: ["longitude"],
  });

export type SettingsValues = z.infer<typeof settingsSchema>;

export function toFormValues(s: RestaurantSettings): SettingsValues {
  return {
    name: s.name,
    description: s.description ?? "",
    logoKey: s.logoKey,
    cuisineTags: s.cuisineTags,
    phone: s.phone ?? "",
    addressLine1: s.addressLine1,
    addressLine2: s.addressLine2 ?? "",
    city: s.city,
    state: s.state ?? "",
    postalCode: s.postalCode ?? "",
    country: s.country,
    timezone: s.timezone,
    currency: (SUPPORTED_CURRENCIES as readonly string[]).includes(s.currency)
      ? (s.currency as SettingsValues["currency"])
      : "INR",
    // "12.50" → "12.5": friendlier to edit.
    taxRatePercent: String(Number(s.taxRatePercent)),
    serviceChargePercent: String(Number(s.serviceChargePercent)),
    tippingEnabled: s.tippingEnabled,
    hasWaiterService: s.hasWaiterService,
    openingHours: s.openingHours.map((d) => ({ ...d, closesAt: fromApiClose(d.closesAt) })),
    coverKey: s.coverKey,
    latitude: s.latitude,
    longitude: s.longitude,
    marketplaceListed: s.marketplaceListed,
    soldOutDisplay: s.soldOutDisplay === "HIDE" ? "HIDE" : "SHOW",
    lowPortionsThreshold: String(s.lowPortionsThreshold ?? 5),
  };
}

export function toPayload(v: SettingsValues) {
  return {
    ...v,
    description: v.description || null,
    phone: v.phone || null,
    addressLine2: v.addressLine2 || null,
    state: v.state || null,
    postalCode: v.postalCode || null,
    country: v.country.toUpperCase(),
    openingHours: v.openingHours.map((d) => ({ ...d, closesAt: toApiClose(d.closesAt) })),
    lowPortionsThreshold: Number(v.lowPortionsThreshold),
  };
}
