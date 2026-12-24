"use client";

import { STOCK_LEVEL_SEVERITY, StockLevel, UNIT_LABEL, type InventoryItemView, type InventoryOverview } from "@snapdine/types";
import {
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  NativeSelect,
  cn,
  formatMoney,
  type ColumnDef,
} from "@snapdine/ui";
import { Archive, MoreHorizontal, PackagePlus, Pencil, Plus, Scale, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { StockAction } from "@/components/inventory/stock-action-sheet";
import { StockBar, StockStatusChip } from "@/components/inventory/stock-status";
import { formatQty, LEVEL_FILTERS, STOCK_LEVEL_META } from "@/lib/inventory/inventory-ui";

type LevelFilter = "ALL" | StockLevel;

const updated = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
};

/** The stock sheet: what's on the shelf, what needs ordering, one tap to fix it. */
export function StockTab({
  overview,
  loading,
  onOpen,
  onAction,
  onEdit,
  onArchive,
  onCreate,
}: {
  overview: InventoryOverview | undefined;
  loading: boolean;
  onOpen: (item: InventoryItemView) => void;
  onAction: (item: InventoryItemView, action: StockAction) => void;
  onEdit: (item: InventoryItemView) => void;
  onArchive: (item: InventoryItemView) => void;
  onCreate: () => void;
}) {
  const [level, setLevel] = useState<LevelFilter>("ALL");
  const [category, setCategory] = useState("");
  const currency = overview?.currency ?? "INR";
  const items = useMemo(() => overview?.items ?? [], [overview]);
  const categories = useMemo(
    () => [...new Set(items.map((i) => i.category).filter((c): c is string => !!c))].sort(),
    [items],
  );
  const rows = useMemo(
    () => items.filter((i) => (level === "ALL" || i.level === level) && (!category || i.category === category)),
    [items, level, category],
  );

  const columns = useMemo<ColumnDef<InventoryItemView, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Item",
        accessorFn: (i) => `${i.name} ${i.category ?? ""} ${i.supplier?.name ?? ""}`,
        sortingFn: (a, b) => a.original.name.localeCompare(b.original.name),
        cell: ({ row }) => (
          <div className="min-w-[10rem]">
            <p className="font-semibold">{row.original.name}</p>
            <p className="text-xs text-muted-foreground">
              {[row.original.category, row.original.supplier?.name].filter(Boolean).join(" · ") ||
                (row.original.type === "SUPPLY" ? "Supply" : "Ingredient")}
            </p>
          </div>
        ),
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (i) => STOCK_LEVEL_SEVERITY[i.level],
        cell: ({ row }) => <StockStatusChip level={row.original.level} />,
      },
      {
        id: "stock",
        header: "In stock",
        accessorFn: (i) => Number(i.currentQty),
        cell: ({ row }) => (
          <div className="w-36 space-y-1.5">
            <p className="font-semibold tabular-nums">{formatQty(row.original.currentQty, row.original.unit)}</p>
            <StockBar item={row.original} />
          </div>
        ),
      },
      {
        id: "reorder",
        header: "Reorder at",
        accessorFn: (i) => Number(i.reorderLevel),
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">{formatQty(row.original.reorderLevel, row.original.unit)}</span>
        ),
      },
      {
        id: "cost",
        header: "Cost",
        accessorFn: (i) => Number(i.costPerUnit),
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {formatMoney(row.original.costPerUnit, currency)}
            <span className="text-muted-foreground"> / {UNIT_LABEL[row.original.unit]}</span>
          </span>
        ),
      },
      {
        id: "updated",
        header: "Updated",
        accessorFn: (i) => i.updatedAt,
        cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{updated(row.original.updatedAt)}</span>,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          return (
            // Row clicks open the drawer; buttons here must not.
            <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              <Button size="sm" variant="outline" onClick={() => onAction(item, "receive")}>
                <PackagePlus /> Stock in
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onAction(item, "waste")} aria-label={`Log waste for ${item.name}`}>
                <Trash2 /> <span className="hidden xl:inline">Waste</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-8" aria-label={`More actions for ${item.name}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onSelect={() => onAction(item, "adjust")}>
                    <Scale /> Adjust count
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onEdit(item)}>
                    <Pencil /> Edit item
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onArchive(item)} className="text-destructive focus:text-destructive">
                    <Archive /> Archive
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [currency, onAction, onArchive, onEdit],
  );

  const counts = overview?.counts;
  const chip = (value: LevelFilter, label: string, count: number | undefined) => {
    const active = level === value;
    const meta = value === "ALL" ? null : STOCK_LEVEL_META[value];
    const Icon = meta?.icon;
    return (
      <button
        key={value}
        type="button"
        aria-pressed={active}
        onClick={() => setLevel(active && value !== "ALL" ? "ALL" : value)}
        className={cn(
          "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition",
          active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent",
        )}
      >
        {Icon && <Icon className="size-3.5" aria-hidden />}
        {label}
        {count !== undefined && <span className={cn("tabular-nums", !active && "text-muted-foreground")}>{count}</span>}
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
        {chip("ALL", "All", items.length)}
        {LEVEL_FILTERS.map((l) => chip(l, STOCK_LEVEL_META[l].label, counts?.[l]))}
        {categories.length > 0 && (
          <NativeSelect
            aria-label="Filter by category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-9 w-auto rounded-full"
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(i) => i.id}
        loading={loading}
        searchPlaceholder="Search items, categories, suppliers…"
        initialSorting={[{ id: "status", desc: true }]}
        onRowClick={onOpen}
        empty={
          items.length === 0 ? (
            <span className="inline-flex flex-col items-center gap-3">
              Nothing in inventory yet — add what you cook with and what you use up.
              <Button size="sm" onClick={onCreate}>
                <Plus /> Add your first item
              </Button>
            </span>
          ) : (
            "No items match these filters."
          )
        }
      />
    </div>
  );
}
