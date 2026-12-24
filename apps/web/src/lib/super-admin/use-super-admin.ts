"use client";

import type {
  BillingStatus,
  PlanCode,
  PlanView,
  SuperAdminRestaurantDetail,
  SuperAdminRestaurantList,
} from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";

export interface RestaurantFilters {
  status: BillingStatus | null;
  plan: PlanCode | null;
  q: string;
}

/** The console loads up to this many rows; sorting and paging then happen in the table. */
export const LIST_LIMIT = 200;

const LIST_KEY = ["super-admin", "restaurants"] as const;
const detailKey = (id: string | null) => ["super-admin", "restaurant", id] as const;

export function listQueryString(f: RestaurantFilters): string {
  const params = new URLSearchParams({ pageSize: String(LIST_LIMIT), sort: "name" });
  if (f.status) params.set("status", f.status);
  if (f.plan) params.set("plan", f.plan);
  if (f.q.trim()) params.set("q", f.q.trim());
  return params.toString();
}

export function useRestaurantList(filters: RestaurantFilters) {
  const { authFetch } = useAuth();
  const qs = listQueryString(filters);
  return useQuery({
    queryKey: [...LIST_KEY, qs],
    queryFn: () => authFetch<SuperAdminRestaurantList>(`/super-admin/restaurants?${qs}`),
    placeholderData: keepPreviousData,
  });
}

export function useRestaurantDetail(id: string | null) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: detailKey(id),
    queryFn: () => authFetch<SuperAdminRestaurantDetail>(`/super-admin/restaurants/${id}`),
    enabled: !!id,
  });
}

export function usePlans() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: ["super-admin", "plans"],
    queryFn: () => authFetch<PlanView[]>("/super-admin/plans"),
    staleTime: 10 * 60_000,
  });
}

export type SupportAction = "suspend" | "reactivate" | "extend-trial" | "change-plan";

export interface SupportActionInput {
  id: string;
  action: SupportAction;
  reason: string;
  days?: number;
  planId?: string;
}

const DONE: Record<SupportAction, string> = {
  suspend: "Restaurant suspended",
  reactivate: "Restaurant reactivated",
  "extend-trial": "Trial extended",
  "change-plan": "Plan changed",
};

/** Every support action is audited server-side with the reason given here. */
export function useSupportAction() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, reason, days, planId }: SupportActionInput) =>
      authFetch<SuperAdminRestaurantDetail>(`/super-admin/restaurants/${id}/${action}`, {
        method: "POST",
        body: { reason, ...(days !== undefined ? { days } : {}), ...(planId ? { planId } : {}) },
      }),
    onSuccess: (detail, input) => {
      queryClient.setQueryData(detailKey(input.id), detail);
      void queryClient.invalidateQueries({ queryKey: LIST_KEY });
      toast.success(DONE[input.action], { description: detail.name });
    },
    onError: (error) => toast.error("Action failed", { description: errorMessage(error) }),
  });
}
