"use client";

import {
  SOCKET_EVENTS,
  type SalesPoint,
  type StaffPerformance,
  type TodayReport,
  type TopItem,
} from "@snapdine/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";

export interface DateRange {
  from: string; // YYYY-MM-DD, restaurant-local
  to: string;
}

const TODAY_KEY = ["report-today"] as const;

export function useTodayReport() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout>>();

  // Refresh headline stats when the floor changes — debounced, so a burst of
  // events (a busy minute) costs one request, not twenty.
  const refresh = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => void queryClient.invalidateQueries({ queryKey: TODAY_KEY }),
      1500,
    );
  };
  useRealtimeEvent(SOCKET_EVENTS.ORDER_CREATED, refresh);
  useRealtimeEvent(SOCKET_EVENTS.TABLE_STATUS_CHANGED, refresh);
  useEffect(() => () => clearTimeout(timer.current), []);

  return useQuery({
    queryKey: TODAY_KEY,
    queryFn: () => authFetch<TodayReport>("/admin/reports/today"),
    // The day rolls over even when nothing happens.
    refetchInterval: 5 * 60_000,
  });
}

const qs = (range: DateRange, extra: Record<string, string | number> = {}) =>
  new URLSearchParams({ from: range.from, to: range.to, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) }).toString();

export function useSales(range: DateRange, granularity: "day" | "hour") {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: ["report-sales", range, granularity],
    queryFn: () => authFetch<SalesPoint[]>(`/admin/reports/sales?${qs(range, { granularity })}`),
    placeholderData: (previous) => previous,
  });
}

export function useTopItems(range: DateRange, limit = 10) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: ["report-top-items", range, limit],
    queryFn: () => authFetch<TopItem[]>(`/admin/reports/top-items?${qs(range, { limit })}`),
    placeholderData: (previous) => previous,
  });
}

export function useStaffPerformance(range: DateRange) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: ["report-staff", range],
    queryFn: () => authFetch<StaffPerformance[]>(`/admin/reports/staff?${qs(range)}`),
    placeholderData: (previous) => previous,
  });
}

// --- Restaurant-local dates ----------------------------------------------------

/** YYYY-MM-DD in the restaurant's time zone. */
export function localToday(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysInRange(range: DateRange): number {
  return Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000) + 1;
}
