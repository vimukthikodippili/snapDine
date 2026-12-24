"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { AdminMenuItem } from "@snapdine/types";
import { Badge, Switch, cn, formatMoney } from "@snapdine/ui";
import { GripVertical, ImageOff } from "lucide-react";
import { useMenuActions } from "@/lib/menu/use-admin-menu";

// Indian menu convention: green square-dot = vegetarian.
export function VegMark() {
  return (
    <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] border-2 border-tone-success" title="Vegetarian">
      <span className="size-1.5 rounded-full bg-tone-success" />
      <span className="sr-only">Vegetarian</span>
    </span>
  );
}

function ItemCard({
  item,
  currency,
  sortable,
  onEdit,
}: {
  item: AdminMenuItem;
  currency: string;
  sortable: boolean;
  onEdit: (item: AdminMenuItem) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.id, disabled: !sortable });
  const { setAvailability } = useMenuActions();

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-xl border bg-card shadow-soft transition-shadow hover:shadow-md",
        isDragging && "z-10 ring-2 ring-primary",
      )}
    >
      <button
        type="button"
        onClick={() => onEdit(item)}
        className="flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-label={`Edit ${item.name}`}
      >
        <div className="relative aspect-[16/10] w-full bg-muted">
          {item.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- storage URL
            <img
              src={item.photoUrl}
              alt=""
              loading="lazy"
              className={cn("size-full object-cover transition", !item.isAvailable && "grayscale opacity-60")}
            />
          ) : (
            <span className="flex size-full items-center justify-center text-muted-foreground">
              <ImageOff className="size-6" aria-hidden />
            </span>
          )}
          {!item.isAvailable && (
            <Badge variant="danger" className="absolute left-2 top-2 shadow">
              {item.unavailableReason === "AUTO_OUT_OF_STOCK" ? "Out of stock" : "Sold out"}
            </Badge>
          )}
          {item.trackingMode === "PORTIONS" && item.isAvailable && (
            <Badge variant="neutral" className="absolute right-2 top-2 shadow tabular-nums">
              {item.portionsRemaining ?? 0} left
            </Badge>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-1.5 p-3.5">
          <div className="flex items-start justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              {item.isVegetarian && <VegMark />}
              <span className="truncate font-semibold">{item.name}</span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums">{formatMoney(item.price, currency)}</span>
          </div>
          {item.description && <p className="line-clamp-2 text-sm text-muted-foreground">{item.description}</p>}
          {item.allergens.length > 0 && (
            <div className="mt-auto flex flex-wrap gap-1 pt-1">
              {item.allergens.map((a) => (
                <Badge key={a} variant="neutral" className="px-2 text-[11px] capitalize">
                  {a.replace("-", " ")}
                </Badge>
              ))}
            </div>
          )}
        </div>
      </button>

      <div className="flex items-center justify-between gap-2 border-t px-3.5 py-2.5">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Switch
            checked={item.isAvailable}
            onCheckedChange={(isAvailable) => setAvailability.mutate({ id: item.id, isAvailable })}
            aria-label={`${item.name} in stock`}
          />
          <span className={item.isAvailable ? "text-tone-success-foreground" : "text-tone-danger-foreground"}>
            {item.isAvailable ? "In stock" : "Sold out"}
          </span>
        </label>
        {sortable && (
          <button
            ref={setActivatorNodeRef}
            type="button"
            {...attributes}
            {...listeners}
            className="cursor-grab touch-none rounded p-1.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
            aria-label={`Reorder ${item.name}`}
          >
            <GripVertical className="size-4" />
          </button>
        )}
      </div>
    </li>
  );
}

export function ItemGrid({
  items,
  categoryId,
  currency,
  sortable,
  onEdit,
}: {
  items: AdminMenuItem[];
  /** Null for uncategorized items (not reorderable). */
  categoryId: string | null;
  currency: string;
  sortable: boolean;
  onEdit: (item: AdminMenuItem) => void;
}) {
  const { reorderItems } = useMenuActions();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const canSort = sortable && !!categoryId;

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id || !categoryId) return;
    const ids = items.map((i) => i.id);
    reorderItems.mutate({
      categoryId,
      ids: arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))),
    });
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((i) => i.id)} strategy={rectSortingStrategy}>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4" aria-label="Menu items">
          {items.map((item) => (
            <ItemCard key={item.id} item={item} currency={currency} sortable={canSort} onEdit={onEdit} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
