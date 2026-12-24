import type { ReceiptView } from "@snapdine/types";
import { Button, EmptyState, Logo } from "@snapdine/ui";
import { Download, ReceiptText } from "lucide-react";
import type { Metadata } from "next";
import { ReceiptDocument } from "@/components/payments/receipt-document";
import { API_BASE_URL } from "@/lib/api-client";
import { PrintButton } from "./print-button";

// The link in receipt emails. The token is a signed, expiring capability, so
// the page must never be indexed or leak the URL via Referer.
export const metadata: Metadata = {
  title: "Your receipt",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

async function fetchReceipt(token: string): Promise<ReceiptView | null> {
  const res = await fetch(`${API_BASE_URL}/public/receipts/${encodeURIComponent(token)}`, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()) as ReceiptView;
}

export default async function ReceiptPage({ params }: { params: { token: string } }) {
  const receipt = await fetchReceipt(params.token).catch(() => null);

  return (
    <div className="min-h-dvh bg-muted/40 print:bg-white">
      <header className="flex h-14 items-center justify-center border-b bg-background print:hidden">
        <Logo />
      </header>
      <main className="mx-auto max-w-md space-y-5 px-4 py-8">
        {receipt ? (
          <>
            <ReceiptDocument receipt={receipt} />
            <div className="grid grid-cols-2 gap-2 print:hidden">
              <PrintButton />
              <Button asChild variant="outline">
                <a href={`${API_BASE_URL}/public/receipts/${encodeURIComponent(params.token)}/pdf`} download>
                  <Download /> Download PDF
                </a>
              </Button>
            </div>
          </>
        ) : (
          <EmptyState
            icon={<ReceiptText />}
            title="This receipt link has expired"
            description="Receipt links work for 90 days. Ask the restaurant if you need a copy."
          />
        )}
      </main>
    </div>
  );
}
