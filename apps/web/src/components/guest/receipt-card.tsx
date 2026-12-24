"use client";

import type { ReceiptView } from "@snapdine/types";
import { Button, Input, Skeleton, toast } from "@snapdine/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Download, Link2, Mail } from "lucide-react";
import { useState } from "react";
import { ReceiptDocument } from "@/components/payments/receipt-document";
import { errorMessage } from "@/lib/api-client";
import { downloadFile } from "@/lib/download";
import { useGuest } from "@/lib/guest/guest-context";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (value: string) => EMAIL.test(value.trim()) && value.trim().length <= 254;

/** The guest's receipt: shown after paying, downloadable, emailable, shareable. */
export function ReceiptCard({ paymentId, token }: { paymentId: string; token: string | null }) {
  const { guestFetch, session } = useGuest();
  const receipt = useQuery({
    queryKey: ["guest", "receipt", paymentId],
    queryFn: () => guestFetch<ReceiptView>(`/customer/payments/${paymentId}/receipt`),
  });
  const [email, setEmail] = useState("");
  const [copied, setCopied] = useState(false);
  const send = useMutation({
    mutationFn: () =>
      guestFetch(`/customer/payments/${paymentId}/receipt/email`, { method: "POST", body: { email: email.trim() } }),
    onSuccess: () => toast.success("Receipt on its way", { description: email.trim() }),
    onError: (error) => toast.error("Couldn’t email the receipt", { description: errorMessage(error) }),
  });

  const link = token ? `${window.location.origin}/receipts/${token}` : null;
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.open(link, "_blank", "noopener");
    }
  };

  if (receipt.isPending) return <Skeleton className="mx-auto h-72 w-full max-w-sm rounded-2xl" />;
  if (receipt.isError || !receipt.data) return null;

  return (
    <section aria-label="Your receipt" className="space-y-3 text-left">
      <ReceiptDocument receipt={receipt.data} />
      <div className="mx-auto grid max-w-sm grid-cols-2 gap-2">
        <Button
          variant="outline"
          onClick={() =>
            downloadFile(`/customer/payments/${paymentId}/receipt/pdf`, session.accessToken, "receipt.pdf").catch((e) =>
              toast.error("Download failed", { description: errorMessage(e) }),
            )
          }
        >
          <Download /> PDF
        </Button>
        <Button variant="outline" onClick={copy} disabled={!link}>
          {copied ? <Check /> : <Link2 />} {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
      <form
        className="mx-auto flex max-w-sm gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (isEmail(email)) send.mutate();
        }}
      >
        <Input
          type="email"
          inputMode="email"
          autoComplete="email"
          aria-label="Email address for the receipt"
          placeholder="Email me this receipt"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="h-10"
        />
        <Button type="submit" variant="secondary" disabled={!isEmail(email)} loading={send.isPending}>
          {!send.isPending && <Mail />} Send
        </Button>
      </form>
    </section>
  );
}
