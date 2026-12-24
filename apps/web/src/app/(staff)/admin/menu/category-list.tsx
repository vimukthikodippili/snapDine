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
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { AdminMenuCategory } from "@snapdine/types";
import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  cn,
} from "@snapdine/ui";
import { Eye, EyeOff, GripVertical, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useMenuActions } from "@/lib/menu/use-admin-menu";

export const UNCATEGORIZED = "__uncategorized__";

function InlineName({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const commit = () => {
    const name = value.trim();
    if (name && name !== initial) onSave(name);
    else onCancel();
  };
  return (
    <Input
      autoFocus
      value={value}
      maxLength={50}
      aria-label="Category name"
      className="h-9"
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") onCancel();
      }}
    />
  );
}

function SortableCategory({
  category,
  selected,
  onSelect,
}: {
  category: AdminMenuCategory;
  selected: boolean;
  onSelect: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: category.id });
  const { updateCategory, deleteCategory } = useMenuActions();
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const soldOut = category.items.filter((i) => !i.isAvailable).length;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group flex items-center gap-1 rounded-lg pr-1 transition-colors",
        selected ? "bg-primary/10" : "hover:bg-accent",
        isDragging && "z-10 bg-card shadow-soft ring-2 ring-primary",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        className="cursor-grab touch-none rounded p-1.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        aria-label={`Reorder ${category.name}`}
      >
        <GripVertical className="size-4" />
      </button>

      {renaming ? (
        <div className="flex-1 py-1">
          <InlineName
            initial={category.name}
            onCancel={() => setRenaming(false)}
            onSave={(name) => {
              setRenaming(false);
              updateCategory.mutate({ id: category.id, name });
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={onSelect}
          aria-current={selected ? "true" : undefined}
          className={cn(
            "flex min-w-0 flex-1 items-center justify-between gap-2 py-2.5 text-left text-sm font-semibold",
            selected ? "text-primary" : "text-foreground",
            !category.isActive && "opacity-60",
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{category.name}</span>
            {!category.isActive && <EyeOff className="size-3.5 shrink-0" aria-label="Hidden from guests" />}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
            {soldOut > 0 && (
              <span className="rounded-full bg-tone-danger-subtle px-1.5 text-tone-danger-foreground" title={`${soldOut} sold out`}>
                {soldOut}
              </span>
            )}
            <span className="tabular-nums">{category.items.length}</span>
          </span>
        </button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8 opacity-60 group-hover:opacity-100" aria-label={`${category.name} options`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setRenaming(true)}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => updateCategory.mutate({ id: category.id, isActive: !category.isActive })}>
            {category.isActive ? <EyeOff /> : <Eye />}
            {category.isActive ? "Hide from guests" : "Show to guests"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setConfirmDelete(true)} className="text-destructive focus:text-destructive">
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${category.name}"?`}
        description={
          category.items.length
            ? `It still has ${category.items.length} item${category.items.length === 1 ? "" : "s"}. Move or archive them first.`
            : "This removes the empty category from your menu."
        }
        confirmLabel="Delete category"
        destructive
        loading={deleteCategory.isPending}
        onConfirm={() => deleteCategory.mutate(category.id, { onSettled: () => setConfirmDelete(false) })}
      />
    </li>
  );
}

export function CategoryList({
  categories,
  uncategorizedCount,
  selectedId,
  onSelect,
}: {
  categories: AdminMenuCategory[];
  uncategorizedCount: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { reorderCategories, createCategory } = useMenuActions();
  const [adding, setAdding] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = categories.map((c) => c.id);
    const next = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    reorderCategories.mutate(next);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Categories</h2>
        <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
          <Plus /> Add
        </Button>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={categories.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          <ul className="space-y-0.5" aria-label="Menu categories (drag to reorder)">
            {categories.map((category) => (
              <SortableCategory
                key={category.id}
                category={category}
                selected={selectedId === category.id}
                onSelect={() => onSelect(category.id)}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      {adding && (
        <div className="px-1">
          <InlineName
            initial=""
            onCancel={() => setAdding(false)}
            onSave={(name) => {
              setAdding(false);
              createCategory.mutate(name, { onSuccess: (category) => onSelect(category.id) });
            }}
          />
          <p className="mt-1 px-1 text-xs text-muted-foreground">Enter to save · Esc to cancel</p>
        </div>
      )}

      {uncategorizedCount > 0 && (
        <button
          type="button"
          onClick={() => onSelect(UNCATEGORIZED)}
          className={cn(
            "flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-semibold italic",
            selectedId === UNCATEGORIZED ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent",
          )}
        >
          No category
          <span className="text-xs not-italic tabular-nums">{uncategorizedCount}</span>
        </button>
      )}
    </div>
  );
}
