"use client";

import { SOCKET_EVENTS, type StaffMember, type StaffOverview } from "@snapdine/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";

export const STAFF_KEY = ["staff"] as const;

export function useStaffOverview() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  // Who's on shift changes as waiters clock in and out.
  useRealtimeEvent(SOCKET_EVENTS.SHIFT_CHANGED, () => void queryClient.invalidateQueries({ queryKey: STAFF_KEY }));
  return useQuery({
    queryKey: STAFF_KEY,
    queryFn: () => authFetch<StaffOverview>("/admin/staff"),
    staleTime: 30_000,
  });
}

export const memberName = (m: Pick<StaffMember, "firstName" | "lastName" | "email">) =>
  [m.firstName, m.lastName].filter(Boolean).join(" ") || m.email;

/** People who can be given tables: active waiters, and admins who serve. */
export const assignable = (members: StaffMember[] = []) =>
  members.filter((m) => m.isActive && (m.role === "WAITER" || m.role === "RESTAURANT_ADMIN"));
