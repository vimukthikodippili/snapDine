import { ErrorState } from "@snapdine/ui";
import { Store } from "lucide-react";

// What guests see when a restaurant can't take orders (paused account,
// deactivated, …). Deliberately calm and neutral: diners never hear about
// the restaurant's subscription or billing.
export const UNAVAILABLE_COPY = {
  title: "Not taking orders right now",
  description:
    "This restaurant isn’t accepting orders through SnapDine at the moment. A member of staff will be happy to help you.",
} as const;

export function RestaurantUnavailable({ restaurantName }: { restaurantName?: string }) {
  return (
    <ErrorState
      tone="warning"
      icon={<Store />}
      title={restaurantName ? `${restaurantName} isn’t taking orders right now` : UNAVAILABLE_COPY.title}
      description={UNAVAILABLE_COPY.description}
    />
  );
}

export function isRestaurantUnavailable(code: string | undefined): boolean {
  return code === "RESTAURANT_UNAVAILABLE" || code === "RESTAURANT_INACTIVE";
}
