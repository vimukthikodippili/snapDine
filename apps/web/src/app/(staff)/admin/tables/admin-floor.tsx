"use client";

import type { FloorTable } from "@snapdine/types";
import { Button, EmptyState, ErrorState, FloorPlanGrid, PageHeader } from "@snapdine/ui";
import { LayoutGrid, PartyPopper, Plus, SearchX } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { AddTableDialog } from "@/components/tables/add-table-dialog";
import { FloorSkeleton } from "@/components/tables/floor-skeleton";
import { FloorToolbar, useFloorFilter } from "@/components/tables/floor-toolbar";
import { QrDialog } from "@/components/tables/qr-dialog";
import { TableSheet } from "@/components/tables/table-sheet";
import { errorMessage } from "@/lib/api-client";
import { useMyRestaurant } from "@/components/staff/admin-sidebar";
import { useLiveFloor } from "@/lib/tables/use-live-floor";

// The live floor. `embedded` = shown inside the Tables page tabs, which
// provide the page header; standalone it renders its own.
export function AdminFloor({ embedded = false }: { embedded?: boolean }) {
  const { floor, tables, recentlyChanged } = useLiveFloor();
  const filter = useFloorFilter(tables);
  const searchParams = useSearchParams();
  const restaurant = useMyRestaurant();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [qrTable, setQrTable] = useState<FloorTable | null>(null);
  const [adding, setAdding] = useState(false);
  // The sheet follows the live cache, so it updates as events arrive.
  const selected = tables.find((t) => t.id === selectedId) ?? null;
  const sections = useMemo(
    () => [...new Set(tables.map((t) => t.section).filter((s): s is string => !!s))].sort(),
    [tables],
  );

  return (
    <div className="space-y-6">
      {!embedded && (
        <PageHeader
          title="Floor plan"
          description={restaurant.data ? `${restaurant.data.name} · updates live` : "Updates live as guests scan and order"}
          actions={
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add table
            </Button>
          }
        />
      )}

      {searchParams.get("welcome") === "1" && (
        <div className="flex items-start gap-3 rounded-xl border border-tone-success/30 bg-tone-success-subtle p-4 text-tone-success-foreground animate-fade-in-up">
          <PartyPopper className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">Your restaurant is ready.</p>
            <p className="text-sm">Add your first table, then open it to print its QR code so guests can start ordering.</p>
          </div>
        </div>
      )}

      {floor.isPending && <FloorSkeleton />}

      {floor.isError && (
        <ErrorState
          title="Couldn't load your floor"
          description={errorMessage(floor.error)}
          action={<Button onClick={() => floor.refetch()}>Try again</Button>}
        />
      )}

      {floor.isSuccess && tables.length === 0 && (
        <EmptyState
          icon={<LayoutGrid />}
          title="No tables yet"
          description="Add your tables to build the floor plan. Each one gets a QR code guests scan to order."
          action={
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add your first table
            </Button>
          }
          className="rounded-xl border bg-card"
        />
      )}

      {floor.isSuccess && tables.length > 0 && (
        <>
          <FloorToolbar scope={tables} filter={filter} />
          {filter.filtered.length ? (
            <FloorPlanGrid
              tables={filter.filtered}
              highlightIds={recentlyChanged}
              selectedId={selectedId}
              onTableClick={(table) => setSelectedId(table.id)}
            />
          ) : (
            <EmptyState
              icon={<SearchX />}
              title="No tables match"
              description="Try a different status or search."
              action={
                <Button variant="outline" onClick={filter.clear}>
                  Clear filters
                </Button>
              }
            />
          )}
        </>
      )}

      <TableSheet
        table={selected}
        mode="admin"
        onClose={() => setSelectedId(null)}
        onShowQr={(table) => setQrTable(table)}
      />
      <QrDialog table={qrTable} onClose={() => setQrTable(null)} />
      <AddTableDialog open={adding} onOpenChange={setAdding} sections={sections} />
    </div>
  );
}
