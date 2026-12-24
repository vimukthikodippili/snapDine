"use client";

import {
  PaymentProvider,
  type CreatedOrder,
  type GuestBill,
  type GuestOrdersResponse,
  type GuestPaymentRequest,
  type ManualOrderItem,
  type PaymentConfirmResult,
  type PaymentIntentResult,
  type ReviewRequest,
  type ReviewState,
  type TableCallReason,
  type TableCallState,
} from "@snapdine/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { payWithRazorpay } from "@/lib/payments/razorpay";
import { guestKeys, useGuest } from "./guest-context";

// --- Orders ----------------------------------------------------------------------

export function useGuestOrders() {
  const { guestFetch, setOffsetFrom } = useGuest();
  const query = useQuery({
    queryKey: guestKeys.orders,
    queryFn: () => guestFetch<GuestOrdersResponse>("/customer/orders"),
  });
  const serverTime = query.data?.serverTime;
  useEffect(() => {
    if (serverTime) setOffsetFrom(serverTime);
  }, [serverTime, setOffsetFrom]);
  return query;
}

export function usePlaceOrder() {
  const { guestFetch } = useGuest();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (items: ManualOrderItem[]) =>
      guestFetch<CreatedOrder>("/customer/orders", { method: "POST", body: { items } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: guestKeys.orders });
      void queryClient.invalidateQueries({ queryKey: guestKeys.bill });
    },
  });
}

// --- Bill & payment -----------------------------------------------------------------

export function useGuestBill() {
  const { guestFetch } = useGuest();
  return useQuery({ queryKey: guestKeys.bill, queryFn: () => guestFetch<GuestBill>("/customer/bill") });
}

export type PayStage = "idle" | "opening" | "paying" | "confirming";

/**
 * One button, three steps: open the payment (server computes the amount),
 * collect it (Razorpay Checkout, or the test card simulator), then confirm
 * it with the API. `stage` drives the button's loading copy.
 */
export function usePayBill() {
  const { guestFetch, session } = useGuest();
  const queryClient = useQueryClient();
  const [stage, setStage] = useState<PayStage>("idle");
  const mutation = useMutation({
    mutationFn: async ({ request, cardNumber }: { request: GuestPaymentRequest; cardNumber: string }) => {
      try {
        setStage("opening");
        const intent = await guestFetch<PaymentIntentResult>("/customer/payments", { method: "POST", body: request });
        let result: PaymentConfirmResult;
        if (intent.checkout?.provider === PaymentProvider.RAZORPAY) {
          setStage("paying");
          const proof = await payWithRazorpay(intent.checkout, {
            name: session.restaurant.name,
            description: `Table ${session.table.label}`,
            email: request.receiptEmail,
          });
          setStage("confirming");
          result = await guestFetch<PaymentConfirmResult>(`/customer/payments/${intent.paymentId}/verify`, {
            method: "POST",
            body: proof,
          });
        } else {
          setStage("confirming");
          result = await guestFetch<PaymentConfirmResult>(`/customer/payments/${intent.paymentId}/confirm`, {
            method: "POST",
            body: { cardNumber },
          });
        }
        return { intent, result };
      } finally {
        setStage("idle");
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: guestKeys.bill });
      void queryClient.invalidateQueries({ queryKey: guestKeys.orders });
    },
  });
  return Object.assign(mutation, { stage });
}

// --- Call waiter ---------------------------------------------------------------------

export function useTableCall() {
  const { guestFetch } = useGuest();
  const queryClient = useQueryClient();
  const call = useQuery({
    queryKey: guestKeys.call,
    queryFn: () => guestFetch<TableCallState | null>("/customer/table-calls/current"),
  });
  const create = useMutation({
    mutationFn: (reason: TableCallReason) =>
      guestFetch<TableCallState>("/customer/table-calls", { method: "POST", body: { reason } }),
    onSuccess: (state) => queryClient.setQueryData(guestKeys.call, state),
  });
  return { call, create };
}

// --- Reviews -------------------------------------------------------------------------

export function useReviewState() {
  const { guestFetch } = useGuest();
  return useQuery({ queryKey: guestKeys.review, queryFn: () => guestFetch<ReviewState>("/customer/reviews/state") });
}

export function useSubmitReview() {
  const { guestFetch } = useGuest();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ReviewRequest) => guestFetch<ReviewState>("/customer/reviews", { method: "POST", body }),
    onSuccess: (state) => queryClient.setQueryData(guestKeys.review, state),
  });
}
