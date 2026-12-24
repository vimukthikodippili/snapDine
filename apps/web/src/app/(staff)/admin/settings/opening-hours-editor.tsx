"use client";

import { Button, Input, Switch, cn } from "@snapdine/ui";
import { Copy } from "lucide-react";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import type { SettingsValues } from "./settings-schema";

// Monday-first, as people read a week; dayOfWeek stays 0 = Sunday.
export const WEEK = [
  { day: 1, label: "Monday" },
  { day: 2, label: "Tuesday" },
  { day: 3, label: "Wednesday" },
  { day: 4, label: "Thursday" },
  { day: 5, label: "Friday" },
  { day: 6, label: "Saturday" },
  { day: 0, label: "Sunday" },
] as const;

export function OpeningHoursEditor() {
  const { control, setValue, getValues, formState } = useFormContext<SettingsValues>();
  const hours = useWatch({ control, name: "openingHours" });
  const indexOf = (day: number) => hours.findIndex((h) => h.dayOfWeek === day);

  const copyMondayToAll = () => {
    const monday = getValues("openingHours").find((h) => h.dayOfWeek === 1);
    if (!monday) return;
    setValue(
      "openingHours",
      getValues("openingHours").map((h) => ({ ...monday, dayOfWeek: h.dayOfWeek })),
      { shouldDirty: true, shouldValidate: true },
    );
  };

  return (
    <div className="space-y-1">
      {WEEK.map(({ day, label }, row) => {
        const index = indexOf(day);
        if (index === -1) return null;
        const closed = hours[index].isClosed;
        const error = formState.errors.openingHours?.[index]?.closesAt?.message;
        return (
          <div
            key={day}
            className={cn(
              "grid grid-cols-[6.5rem_auto_1fr] items-center gap-3 rounded-lg px-2 py-2 sm:grid-cols-[8rem_auto_1fr_auto]",
              row % 2 === 0 && "bg-muted/40",
            )}
          >
            <span className="text-sm font-medium">{label}</span>
            <Controller
              control={control}
              name={`openingHours.${index}.isClosed`}
              render={({ field }) => (
                <Switch
                  checked={!field.value}
                  onCheckedChange={(open) => field.onChange(!open)}
                  aria-label={`${label} open`}
                />
              )}
            />
            {closed ? (
              <span className="text-sm text-muted-foreground">Closed</span>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Controller
                  control={control}
                  name={`openingHours.${index}.opensAt`}
                  render={({ field }) => (
                    <Input type="time" className="h-9 w-[7.5rem]" aria-label={`${label} opens at`} {...field} />
                  )}
                />
                <span className="text-sm text-muted-foreground">to</span>
                <Controller
                  control={control}
                  name={`openingHours.${index}.closesAt`}
                  render={({ field }) => (
                    <Input
                      type="time"
                      className="h-9 w-[7.5rem]"
                      aria-label={`${label} closes at`}
                      aria-invalid={!!error}
                      {...field}
                    />
                  )}
                />
                {error && <span className="w-full text-xs text-destructive" role="alert">{error}</span>}
              </div>
            )}
            {day === 1 ? (
              <Button type="button" variant="ghost" size="sm" onClick={copyMondayToAll} className="col-span-3 justify-self-start sm:col-span-1">
                <Copy /> Copy to all days
              </Button>
            ) : (
              <span className="hidden sm:block" />
            )}
          </div>
        );
      })}
      <p className="px-2 pt-2 text-xs text-muted-foreground">
        Closing at 00:00 means midnight. Times are in the restaurant&apos;s time zone.
      </p>
    </div>
  );
}
