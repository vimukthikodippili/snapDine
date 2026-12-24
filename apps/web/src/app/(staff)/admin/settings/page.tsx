"use client";

import { Button, ErrorState, Skeleton } from "@snapdine/ui";
import { useMyRestaurant } from "@/components/staff/admin-sidebar";
import { errorMessage } from "@/lib/api-client";
import { SettingsForm } from "./settings-form";

export default function SettingsPage() {
  const restaurant = useMyRestaurant();

  if (restaurant.isPending) {
    return (
      <div className="space-y-6" aria-busy aria-label="Loading settings">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (restaurant.isError) {
    return (
      <ErrorState
        title="Couldn't load your settings"
        description={errorMessage(restaurant.error)}
        action={<Button onClick={() => restaurant.refetch()}>Try again</Button>}
      />
    );
  }
  // Keyed by restaurant so the form re-initialises if the data is replaced.
  return <SettingsForm key={restaurant.data.id} settings={restaurant.data} />;
}
