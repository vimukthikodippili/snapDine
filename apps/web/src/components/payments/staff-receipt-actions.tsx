"use client";

import { Button, Input, toast } from "@snapdine/ui";
import { useMutation } from "@tanstack/react-query";
import { Mail, Printer } from "lucide-react";
import { useState } from "react";
import { isEmail } from "@/components/guest/receipt-card";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { downloadFile } from "@/lib/download";

/** Waiter app: print (PDF) or email the receipt for a payment just taken. */
export function StaffReceiptActions({ paymentId, receiptNumber }: { paymentId: string; receiptNumber: string }) {
  const { authFetch, getAccessToken } = useAuth();
  const [email, setEmail] = useState("");
  const send = useMutation({
    mutationFn: () => authFetch(`/waiter/payments/${paymentId}/receipt/email`, { method: "POST", body: { email: email.trim() } }),
    onSuccess: () => {
      toast.success("Receipt emailed", { description: email.trim() });
      setEmail("");
    },
    onError: (error) => toast.error("Couldn’t email the receipt", { description: errorMessage(error) }),
  });

  return (
    <section aria-label="Receipt" className="space-y-2 rounded-2xl border bg-card p-4 text-left">
      <p className="text-sm">
        Receipt <strong className="font-mono">{receiptNumber}</strong>
      </p>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="shrink-0"
          onClick={async () =>
            downloadFile(`/waiter/payments/${paymentId}/receipt/pdf`, await getAccessToken(), `receipt-${receiptNumber}.pdf`).catch((e) =>
              toast.error("Couldn’t get the receipt", { description: errorMessage(e) }),
            )
          }
        >
          <Printer /> PDF
        </Button>
        <form
          className="flex flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (isEmail(email)) send.mutate();
          }}
        >
          <Input
            type="email"
            inputMode="email"
            aria-label="Guest's email for the receipt"
            placeholder="Guest’s email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={!isEmail(email)} loading={send.isPending} aria-label="Email receipt">
            {!send.isPending && <Mail />}
          </Button>
        </form>
      </div>
    </section>
  );
}
