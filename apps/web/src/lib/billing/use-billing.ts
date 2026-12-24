"use client";

import {
  BillingProvider,
  ErrorCode,
  SOCKET_EVENTS,
  type BillingInterval,
  type BillingOverview,
  type BillingSimulation,
  type BillingStatusChangedEvent,
  type BillingStatusSummary,
  type ManageUrlResult,
  type SubscribeResult,
} from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { authorizeRazorpaySubscription, PaymentCancelledError } from "@/lib/payments/razorpay";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";
import { newIdempotencyKey } from "@/lib/waiter/checkout";

export const BILLING_STATUS_KEY = ["billing-status"] as const;
export const BILLING_KEY = ["billing"] as const;

/**
 * The restaurant's subscription status for the banner and lock screen. Any
 * staff role may read it (even while suspended). Kept live by the
 * billing.status_changed event, and re-checked whenever any request is
 * refused with SUBSCRIPTION_INACTIVE.
 */
export function useBillingStatus() {
  const { authFetch, user } = useAuth();
  const queryClient = useQueryClient();
  const enabled = !!user?.restaurantId;
  const query = useQuery({
    queryKey: BILLING_STATUS_KEY,
    queryFn: () => authFetch<BillingStatusSummary>("/billing/status"),
    enabled,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });

  useRealtimeEvent<BillingStatusChangedEvent>(SOCKET_EVENTS.BILLING_STATUS_CHANGED, () => {
    void queryClient.invalidateQueries({ queryKey: BILLING_STATUS_KEY });
    void queryClient.invalidateQueries({ queryKey: BILLING_KEY });
    // Locked or unlocked: every screen's data may have changed.
    void queryClient.invalidateQueries({ predicate: (q) => q.state.status === "error" });
  });

  // Any API call refused for billing reasons means our status is stale.
  useEffect(() => {
    if (!enabled) return;
    return queryClient.getQueryCache().subscribe((event) => {
      const error = event.query.state.error;
      if (
        event.type === "updated" &&
        error instanceof ApiError &&
        error.code === ErrorCode.SUBSCRIPTION_INACTIVE &&
        event.query.queryKey[0] !== BILLING_STATUS_KEY[0]
      ) {
        void queryClient.invalidateQueries({ queryKey: BILLING_STATUS_KEY });
      }
    });
  }, [enabled, queryClient]);

  return query;
}

export function useBillingOverview() {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: BILLING_KEY,
    queryFn: () => authFetch<BillingOverview>("/billing"),
    retry: false,
  });
}

function useApplyOverview() {
  const queryClient = useQueryClient();
  return (overview: BillingOverview) => {
    queryClient.setQueryData(BILLING_KEY, overview);
    void queryClient.invalidateQueries({ queryKey: BILLING_STATUS_KEY });
  };
}

export type SubscribeStage = "idle" | "opening" | "authorising" | "confirming";

/**
 * One button, three steps: start the subscription (server), authorise the
 * mandate (Razorpay Checkout, or the simulator's confirm), confirm (server
 * verifies). The plan becomes ACTIVE when the first charge is confirmed —
 * by webhook, never by the browser.
 */
export function useSubscribe(opts: { restaurantName: string; email?: string; onTestCheckout: () => Promise<boolean> }) {
  const { authFetch } = useAuth();
  const apply = useApplyOverview();
  const [stage, setStage] = useState<SubscribeStage>("idle");
  const mutation = useMutation({
    mutationFn: async (input: { planId: string; planName: string; interval: BillingInterval; key: string }) => {
      try {
        setStage("opening");
        const started = await authFetch<SubscribeResult>("/billing/subscribe", {
          method: "POST",
          body: { planId: input.planId, interval: input.interval, idempotencyKey: input.key },
        });
        setStage("authorising");
        let proof: { subscriptionId: string; paymentId?: string; signature?: string };
        if (started.checkout.provider === BillingProvider.RAZORPAY) {
          proof = await authorizeRazorpaySubscription(started.checkout, {
            name: "SnapDine",
            description: `${input.planName} plan for ${opts.restaurantName}`,
            email: opts.email,
          });
        } else {
          if (!(await opts.onTestCheckout())) throw new PaymentCancelledError();
          proof = { subscriptionId: started.checkout.subscriptionId };
        }
        setStage("confirming");
        return await authFetch<BillingOverview>("/billing/subscribe/confirm", { method: "POST", body: proof });
      } finally {
        setStage("idle");
      }
    },
    onSuccess: (overview) => {
      apply(overview);
      toast.success(overview.status === "ACTIVE" ? `You’re on ${overview.plan.name}` : "Payment method saved", {
        description:
          overview.status === "ACTIVE"
            ? "Thanks! Your subscription is active."
            : "You won’t be charged until your trial ends.",
      });
    },
    onError: (error) => {
      if (error instanceof PaymentCancelledError) {
        if (error.lastFailure) toast.error("That didn’t go through", { description: `${error.lastFailure} Nothing was charged.` });
        else toast.info("No changes made — nothing was charged");
        return;
      }
      toast.error("Couldn’t start your subscription", { description: errorMessage(error) });
    },
  });
  return Object.assign(mutation, { stage });
}

export function useChangePlan() {
  const { authFetch } = useAuth();
  const apply = useApplyOverview();
  return useMutation({
    mutationFn: (body: { planId: string; interval?: BillingInterval }) =>
      authFetch<BillingOverview>("/billing/change-plan", { method: "POST", body }),
    onSuccess: (overview) => {
      apply(overview);
      toast.success(`Switched to ${overview.plan.name}`, { description: "Your new limits apply right away." });
    },
    onError: (error) => toast.error("Couldn’t change plan", { description: errorMessage(error) }),
  });
}

export function useCancelSubscription() {
  const { authFetch } = useAuth();
  const apply = useApplyOverview();
  return useMutation({
    mutationFn: () => authFetch<BillingOverview>("/billing/cancel", { method: "POST", body: { atPeriodEnd: true } }),
    onSuccess: (overview) => {
      apply(overview);
      toast.success("Subscription cancelled", {
        description: overview.cancelAtPeriodEnd
          ? "You keep full access until the end of the period you’ve paid for."
          : "Your saved payment method was removed.",
      });
    },
    onError: (error) => toast.error("Couldn’t cancel", { description: errorMessage(error) }),
  });
}

export function useManagePaymentMethod() {
  const { authFetch } = useAuth();
  return useMutation({
    mutationFn: () => authFetch<ManageUrlResult>("/billing/manage-url"),
    onSuccess: ({ url }) => {
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      else toast.info("Nothing to update in test mode", { description: "Real card details are managed by Razorpay once billing is live." });
    },
    onError: (error) => toast.error("Couldn’t open the payment page", { description: errorMessage(error) }),
  });
}

/** Dev only (test provider): play the bank. */
export function useSimulateBilling() {
  const { authFetch } = useAuth();
  const apply = useApplyOverview();
  return useMutation({
    mutationFn: (event: BillingSimulation) =>
      authFetch<BillingOverview>("/billing/dev/simulate", { method: "POST", body: { event } }),
    onSuccess: apply,
    onError: (error) => toast.error("Simulation failed", { description: errorMessage(error) }),
  });
}

export const newBillingKey = newIdempotencyKey;
