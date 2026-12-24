"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle, Label, Skeleton, Switch } from "@snapdine/ui";
import { useNotificationPreferences } from "@/lib/notifications/use-notifications";

/**
 * Your own stock-alert emails (per person, not per restaurant), saved as
 * soon as you flip a switch. In-app alerts always arrive.
 */
export function StockAlertPreferences() {
  const { prefs, update } = useNotificationPreferences();
  const rows = [
    {
      key: "emailStockAlerts" as const,
      label: "Email me urgent stock alerts",
      description: "When an item turns Critical or runs out.",
    },
    {
      key: "dailyDigest" as const,
      label: "Daily low-stock summary",
      description: "One email at closing time listing everything to reorder.",
    },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>My stock alerts</CardTitle>
        <CardDescription>Just for you. The notification bell always shows alerts.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {prefs.isPending ? (
          <>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </>
        ) : prefs.isError ? (
          <p className="text-sm text-muted-foreground">Alert settings aren&apos;t available right now.</p>
        ) : (
          rows.map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-4 rounded-lg border p-4">
              <div className="space-y-0.5">
                <Label htmlFor={`pref-${row.key}`}>{row.label}</Label>
                <p className="text-sm text-muted-foreground">{row.description}</p>
              </div>
              <Switch
                id={`pref-${row.key}`}
                checked={prefs.data[row.key]}
                disabled={update.isPending}
                onCheckedChange={(value) => update.mutate({ [row.key]: value })}
              />
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
