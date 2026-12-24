"use client";

import type { InventoryItemView } from "@snapdine/types";
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  PageHeader,
  StatCard,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  formatMoney,
} from "@snapdine/ui";
import { Boxes, CircleAlert, PackageCheck, Plus, TriangleAlert } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { PlanUpgradeCard } from "@/components/inventory/plan-upgrade-card";
import { StockActionSheet, type StockAction } from "@/components/inventory/stock-action-sheet";
import { errorMessage } from "@/lib/api-client";
import { isPlanLocked, useInventoryAction, useInventoryOverview, useSuppliers } from "@/lib/inventory/use-inventory";
import { ItemDetailSheet } from "./item-detail-sheet";
import { ItemFormDialog, type ItemFormState } from "./item-form-dialog";
import { ReportsTab } from "./reports-tab";
import { ShoppingListTab } from "./shopping-list-tab";
import { StockTab } from "./stock-tab";
import { SuppliersTab } from "./suppliers-tab";

const TABS = ["stock", "shopping", "suppliers", "reports"] as const;
type Tab = (typeof TABS)[number];

export function InventoryScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const tab: Tab = TABS.includes(params.get("tab") as Tab) ? (params.get("tab") as Tab) : "stock";
  const setTab = (next: string) => router.replace(next === "stock" ? "/admin/inventory" : `/admin/inventory?tab=${next}`, { scroll: false });

  const overview = useInventoryOverview();
  const locked = isPlanLocked(overview.error);
  const suppliers = useSuppliers({ enabled: overview.isSuccess });

  const [openId, setOpenId] = useState<string | null>(params.get("item"));
  const [form, setForm] = useState<ItemFormState>({ mode: "closed" });
  const [action, setAction] = useState<{ item: InventoryItemView; action: StockAction; qty?: string } | null>(null);
  const [archiving, setArchiving] = useState<InventoryItemView | null>(null);
  const archive = useInventoryAction({
    onSuccess: () => {
      setArchiving(null);
      setOpenId(null);
    },
  });

  const onAction = useCallback((item: InventoryItemView, a: StockAction) => setAction({ item, action: a }), []);
  const onEdit = useCallback((item: InventoryItemView) => setForm({ mode: "edit", item }), []);
  const onArchive = useCallback((item: InventoryItemView) => setArchiving(item), []);
  const categories = useMemo(
    () => [...new Set((overview.data?.items ?? []).map((i) => i.category).filter((c): c is string => !!c))].sort(),
    [overview.data],
  );

  if (locked) {
    return (
      <div className="space-y-6">
        <PageHeader title="Inventory" description="Track stock, get low-stock alerts and stop overselling." />
        <PlanUpgradeCard error={overview.error} />
      </div>
    );
  }
  if (overview.isError) {
    return (
      <ErrorState
        title="Couldn't load your inventory"
        description={errorMessage(overview.error)}
        action={<Button onClick={() => overview.refetch()}>Try again</Button>}
      />
    );
  }

  const data = overview.data;
  const counts = data?.counts;
  const needsOrder = counts ? counts.LOW + counts.CRITICAL + counts.OUT : 0;
  const urgent = counts ? counts.CRITICAL + counts.OUT : 0;
  const currency = data?.currency ?? "INR";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        description="What's on the shelf, what's running low, and what to order."
        actions={
          <Button onClick={() => setForm({ mode: "create" })}>
            <Plus /> Add item
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Stock value" icon={Boxes} value={data ? formatMoney(data.stockValue, currency) : "—"} loading={overview.isPending} />
        <StatCard
          label="Running low"
          icon={TriangleAlert}
          value={data ? `${needsOrder} item${needsOrder === 1 ? "" : "s"}` : "—"}
          loading={overview.isPending}
        />
        <StatCard
          label="Critical or out"
          icon={urgent ? CircleAlert : PackageCheck}
          value={data ? (urgent ? `${urgent} item${urgent === 1 ? "" : "s"}` : "All good") : "—"}
          loading={overview.isPending}
        />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Inventory views">
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="shopping">
            Shopping list
            {needsOrder > 0 && (
              <Badge variant={urgent ? "danger" : "warning"} className="px-1.5 py-0 text-[10px]">
                {needsOrder}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="suppliers">Suppliers</TabsTrigger>
          <TabsTrigger value="reports">Reports</TabsTrigger>
        </TabsList>

        <TabsContent value="stock">
          <StockTab
            overview={data}
            loading={overview.isPending}
            onOpen={(item) => setOpenId(item.id)}
            onAction={onAction}
            onEdit={onEdit}
            onArchive={onArchive}
            onCreate={() => setForm({ mode: "create" })}
          />
        </TabsContent>
        <TabsContent value="shopping">
          <ShoppingListTab onReceive={(item, qty) => setAction({ item, action: "receive", qty })} />
        </TabsContent>
        <TabsContent value="suppliers">
          <SuppliersTab />
        </TabsContent>
        <TabsContent value="reports">
          <ReportsTab />
        </TabsContent>
      </Tabs>

      <ItemDetailSheet itemId={openId} currency={currency} onClose={() => setOpenId(null)} onAction={onAction} onEdit={onEdit} />
      <ItemFormDialog state={form} suppliers={suppliers.data ?? []} categories={categories} onClose={() => setForm({ mode: "closed" })} />
      <StockActionSheet
        item={action?.item ?? null}
        action={action?.action ?? "receive"}
        initialQty={action?.qty}
        scope="admin"
        onClose={() => setAction(null)}
      />

      {archiving && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setArchiving(null)}
          title={`Archive ${archiving.name}?`}
          description={
            archiving.usedInCount > 0
              ? `It's used in ${archiving.usedInCount} recipe${archiving.usedInCount === 1 ? "" : "s"}. Remove it from those dishes first — we'll tell you which.`
              : "It disappears from stock lists and alerts. Its history is kept."
          }
          confirmLabel="Archive item"
          destructive
          loading={archive.isPending}
          onConfirm={() =>
            archive.mutate({
              path: `/admin/inventory/items/${archiving.id}`,
              method: "DELETE",
              success: `${archiving.name} archived`,
            })
          }
        />
      )}
    </div>
  );
}
