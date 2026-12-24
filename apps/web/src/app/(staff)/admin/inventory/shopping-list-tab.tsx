"use client";

import { UNIT_LABEL, type InventoryItemView, type ShoppingList } from "@snapdine/types";
import { Button, EmptyState, ErrorState, Input, Skeleton, formatMoney, toast } from "@snapdine/ui";
import { ClipboardCopy, FileDown, Mail, MessageCircle, PackageCheck, PackagePlus, Phone, Share2 } from "lucide-react";
import { useEffect, useState } from "react";
import { StockStatusChip } from "@/components/inventory/stock-status";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { downloadFile } from "@/lib/download";
import { formatQty, isQtyString, shoppingLineCount, shoppingListText } from "@/lib/inventory/inventory-ui";
import { useShoppingList } from "@/lib/inventory/use-inventory";

/** WhatsApp wants digits only, with country code. Indian 10-digit numbers get +91. */
const whatsappNumber = (phone: string) => {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
};

/**
 * Everything at or below its reorder level, grouped by who you buy it from,
 * with a suggested amount to top back up. Amounts are editable before
 * sharing; "Receive" books the delivery when it arrives.
 */
export function ShoppingListTab({
  onReceive,
}: {
  onReceive: (item: InventoryItemView, qty: string) => void;
}) {
  const { getAccessToken } = useAuth();
  const list = useShoppingList();
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [downloading, setDownloading] = useState(false);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);

  if (list.isPending) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (list.isError) {
    return (
      <ErrorState
        title="Couldn't build the shopping list"
        description={errorMessage(list.error)}
        action={<Button onClick={() => list.refetch()}>Try again</Button>}
      />
    );
  }

  const data: ShoppingList = list.data;
  const count = shoppingLineCount(data);
  if (count === 0) {
    return (
      <div className="rounded-2xl border bg-card">
        <EmptyState
          icon={<PackageCheck />}
          title="Nothing to order"
          description="Every item is above its reorder level. Items appear here as soon as they run low."
        />
      </div>
    );
  }

  const valid = Object.entries(overrides).filter(([, v]) => isQtyString(v));
  const text = shoppingListText(data, Object.fromEntries(valid));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Shopping list copied", { description: "Paste it into WhatsApp, SMS or an email." });
    } catch {
      toast.error("Couldn't copy", { description: "Your browser blocked the clipboard — try Share or PDF instead." });
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: `${data.restaurantName} — order list`, text });
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") toast.error("Couldn't open sharing");
    }
  };
  const pdf = async () => {
    setDownloading(true);
    try {
      await downloadFile("/admin/inventory/shopping-list/pdf", await getAccessToken(), "shopping-list.pdf");
    } catch (error) {
      toast.error("Couldn't download the PDF", { description: errorMessage(error) });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-soft sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-semibold">
            {count} item{count === 1 ? "" : "s"} to order
          </p>
          <p className="text-sm text-muted-foreground">
            Estimated {formatMoney(data.estimatedCost, data.currency)} at your last prices
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={copy}>
            <ClipboardCopy /> Copy as text
          </Button>
          {canShare && (
            <Button variant="outline" onClick={share}>
              <Share2 /> Share
            </Button>
          )}
          <Button variant="outline" onClick={pdf} loading={downloading}>
            {!downloading && <FileDown />} PDF
          </Button>
        </div>
      </div>

      {data.groups.map((group) => {
        if (!group.lines.length) return null;
        const supplier = group.supplier;
        const groupText = shoppingListText(
          { ...data, groups: [group] },
          Object.fromEntries(valid),
        );
        return (
          <section key={supplier?.id ?? "none"} className="overflow-hidden rounded-2xl border bg-card">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-3">
              <div>
                <h3 className="font-semibold">{supplier?.name ?? "No supplier"}</h3>
                {!supplier && <p className="text-xs text-muted-foreground">Link items to a supplier to group them here.</p>}
              </div>
              {supplier && (
                <div className="flex flex-wrap gap-1">
                  {supplier.phone && (
                    <>
                      <Button asChild size="sm" variant="ghost">
                        <a href={`tel:${supplier.phone}`}>
                          <Phone /> Call
                        </a>
                      </Button>
                      <Button asChild size="sm" variant="ghost">
                        <a
                          href={`https://wa.me/${whatsappNumber(supplier.phone)}?text=${encodeURIComponent(groupText)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <MessageCircle /> WhatsApp
                        </a>
                      </Button>
                    </>
                  )}
                  {supplier.email && (
                    <Button asChild size="sm" variant="ghost">
                      <a href={`mailto:${supplier.email}?subject=${encodeURIComponent(`Order from ${data.restaurantName}`)}&body=${encodeURIComponent(groupText)}`}>
                        <Mail /> Email
                      </a>
                    </Button>
                  )}
                </div>
              )}
            </header>
            <ul className="divide-y">
              {group.lines.map(({ item, suggestedQty }) => {
                const value = overrides[item.id] ?? String(Number(suggestedQty));
                const invalid = !isQtyString(value);
                return (
                  <li key={item.id} className="grid gap-3 px-4 py-3 sm:grid-cols-[1fr_auto_auto] sm:items-center">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{item.name}</span>
                        <StockStatusChip level={item.level} />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {formatQty(item.currentQty, item.unit)} left · reorder at {formatQty(item.reorderLevel, item.unit)}
                      </p>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <span className="text-muted-foreground">Order</span>
                      <span className="relative">
                        <Input
                          aria-label={`Amount of ${item.name} to order`}
                          aria-invalid={invalid || undefined}
                          inputMode="decimal"
                          value={value}
                          onChange={(e) => setOverrides({ ...overrides, [item.id]: e.target.value.replace(",", ".") })}
                          className="h-9 w-28 pr-10 text-right tabular-nums"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                          {UNIT_LABEL[item.unit]}
                        </span>
                      </span>
                    </label>
                    <Button size="sm" variant="outline" onClick={() => onReceive(item, invalid ? suggestedQty : value)}>
                      <PackagePlus /> Receive
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <p className="text-xs text-muted-foreground">
        Suggested amounts top each item up to its “order up to” level (or twice the reorder level). The PDF uses the suggested amounts.
      </p>
    </div>
  );
}
