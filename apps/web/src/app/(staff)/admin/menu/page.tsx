"use client";

import type { AdminMenuItem } from "@snapdine/types";
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Skeleton,
} from "@snapdine/ui";
import { BookOpen, Plus, Search, SearchX, UtensilsCrossed } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useMyRestaurant } from "@/components/staff/admin-sidebar";
import { errorMessage } from "@/lib/api-client";
import { allItems, useAdminMenu } from "@/lib/menu/use-admin-menu";
import { CategoryList, UNCATEGORIZED } from "./category-list";
import { ItemDrawer, type DrawerState } from "./item-drawer";
import { ItemGrid } from "./item-grid";

function MenuSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[17rem_1fr]" aria-busy aria-label="Loading menu">
      <Skeleton className="h-80 rounded-xl" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-72 rounded-xl" />
        ))}
      </div>
    </div>
  );
}

export default function MenuPage() {
  const menu = useAdminMenu();
  const restaurant = useMyRestaurant();
  const currency = restaurant.data?.currency ?? "INR";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [drawer, setDrawer] = useState<DrawerState>({ mode: "closed" });

  const categories = useMemo(() => menu.data?.categories ?? [], [menu.data]);
  const uncategorized = useMemo(() => menu.data?.uncategorized ?? [], [menu.data]);

  // Keep a valid selection as categories come and go.
  useEffect(() => {
    if (!menu.data) return;
    const exists =
      selectedId === UNCATEGORIZED ? uncategorized.length > 0 : categories.some((c) => c.id === selectedId);
    if (!exists) setSelectedId(categories[0]?.id ?? (uncategorized.length ? UNCATEGORIZED : null));
  }, [menu.data, categories, uncategorized.length, selectedId]);

  const selected = categories.find((c) => c.id === selectedId) ?? null;
  const searching = query.trim().length > 0;
  const visibleItems: AdminMenuItem[] = useMemo(() => {
    if (!menu.data) return [];
    if (searching) {
      const q = query.trim().toLowerCase();
      return allItems(menu.data).filter(
        (i) => i.name.toLowerCase().includes(q) || i.description?.toLowerCase().includes(q),
      );
    }
    return selectedId === UNCATEGORIZED ? uncategorized : (selected?.items ?? []);
  }, [menu.data, searching, query, selectedId, selected, uncategorized]);

  const totals = useMemo(() => {
    const items = menu.data ? allItems(menu.data) : [];
    return { all: items.length, soldOut: items.filter((i) => !i.isAvailable).length };
  }, [menu.data]);

  const addItem = () =>
    setDrawer({ mode: "create", categoryId: selectedId === UNCATEGORIZED ? null : selectedId });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Menu"
        description={
          menu.data
            ? `${totals.all} item${totals.all === 1 ? "" : "s"}${totals.soldOut ? ` · ${totals.soldOut} sold out` : ""} · changes go live instantly`
            : "Build what guests see when they scan."
        }
        actions={
          <Button onClick={addItem} disabled={!menu.data}>
            <Plus /> Add item
          </Button>
        }
      />

      {menu.isPending && <MenuSkeleton />}
      {menu.isError && (
        <ErrorState
          title="Couldn't load the menu"
          description={errorMessage(menu.error)}
          action={<Button onClick={() => menu.refetch()}>Try again</Button>}
        />
      )}

      {menu.data && categories.length === 0 && uncategorized.length === 0 && (
        <EmptyState
          icon={<BookOpen />}
          title="Start your menu"
          description="Create categories like Starters, Mains and Drinks, then add dishes with photos and prices."
          action={
            <Button onClick={addItem}>
              <Plus /> Add your first item
            </Button>
          }
          className="rounded-xl border bg-card"
        />
      )}

      {menu.data && (categories.length > 0 || uncategorized.length > 0) && (
        <div className="grid items-start gap-6 lg:grid-cols-[17rem_1fr]">
          <aside className="rounded-xl border bg-card p-3 shadow-soft lg:sticky lg:top-8">
            <CategoryList
              categories={categories}
              uncategorizedCount={uncategorized.length}
              selectedId={searching ? null : selectedId}
              onSelect={(id) => {
                setQuery("");
                setSelectedId(id);
              }}
            />
          </aside>

          <section className="min-w-0 space-y-4" aria-label="Items">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-xl font-bold tracking-tight">
                {searching
                  ? `Results for “${query.trim()}”`
                  : selectedId === UNCATEGORIZED
                    ? "No category"
                    : (selected?.name ?? "")}
                {selected && !selected.isActive && !searching && (
                  <span className="ml-2 align-middle text-sm font-medium text-muted-foreground">(hidden from guests)</span>
                )}
              </h2>
              <div className="relative sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search all items…"
                  aria-label="Search menu items"
                  className="h-10 pl-9"
                />
              </div>
            </div>

            {visibleItems.length > 0 ? (
              <>
                <ItemGrid
                  items={visibleItems}
                  categoryId={selectedId === UNCATEGORIZED ? null : selectedId}
                  currency={currency}
                  sortable={!searching}
                  onEdit={(item) => setDrawer({ mode: "edit", item })}
                />
                {!searching && visibleItems.length > 1 && selectedId !== UNCATEGORIZED && (
                  <p className="text-xs text-muted-foreground">Drag the handle on a card to change the order guests see.</p>
                )}
              </>
            ) : searching ? (
              <EmptyState icon={<SearchX />} title="No items match" description="Try a different name or ingredient." />
            ) : (
              <EmptyState
                icon={<UtensilsCrossed />}
                title="Nothing here yet"
                description="Add the first dish to this category."
                action={
                  <Button onClick={addItem}>
                    <Plus /> Add item
                  </Button>
                }
                className="rounded-xl border border-dashed"
              />
            )}
          </section>
        </div>
      )}

      <ItemDrawer
        state={drawer}
        categories={categories}
        currency={currency}
        onClose={() => setDrawer({ mode: "closed" })}
      />
    </div>
  );
}
