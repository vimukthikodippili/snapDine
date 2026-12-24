"use client";

import type { AdminMenu, AdminMenuCategory, AdminMenuItem } from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";

export const MENU_KEY = ["admin-menu"] as const;

// --- Pure cache helpers ---------------------------------------------------------

export function allItems(menu: AdminMenu): AdminMenuItem[] {
  return [...menu.categories.flatMap((c) => c.items), ...menu.uncategorized];
}

export function mapItems(menu: AdminMenu, fn: (item: AdminMenuItem) => AdminMenuItem): AdminMenu {
  return {
    categories: menu.categories.map((c) => ({ ...c, items: c.items.map(fn) })),
    uncategorized: menu.uncategorized.map(fn),
  };
}

/** Puts an item in its (possibly new) category, replacing any old copy. */
export function upsertItem(menu: AdminMenu, item: AdminMenuItem): AdminMenu {
  const without: AdminMenu = {
    categories: menu.categories.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== item.id) })),
    uncategorized: menu.uncategorized.filter((i) => i.id !== item.id),
  };
  const sort = (items: AdminMenuItem[]) => [...items].sort((a, b) => a.sortOrder - b.sortOrder);
  if (!item.categoryId) return { ...without, uncategorized: sort([...without.uncategorized, item]) };
  return {
    ...without,
    categories: without.categories.map((c) =>
      c.id === item.categoryId ? { ...c, items: sort([...c.items, item]) } : c,
    ),
  };
}

export function removeItem(menu: AdminMenu, itemId: string): AdminMenu {
  return {
    categories: menu.categories.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== itemId) })),
    uncategorized: menu.uncategorized.filter((i) => i.id !== itemId),
  };
}

// --- Hooks ------------------------------------------------------------------------

export function useAdminMenu() {
  const { authFetch } = useAuth();
  return useQuery({ queryKey: MENU_KEY, queryFn: () => authFetch<AdminMenu>("/admin/menu") });
}

// Optimistic mutation factory: apply `optimistic` to the cache right away,
// roll back and explain on error, then settle with the server's answer.
function useMenuMutation<TVars, TResult>(options: {
  request: (vars: TVars) => Promise<TResult>;
  optimistic?: (menu: AdminMenu, vars: TVars) => AdminMenu;
  onSuccess?: (result: TResult, vars: TVars, setMenu: (fn: (m: AdminMenu) => AdminMenu) => void) => void;
  errorTitle: string;
  /** Refetch after success (when the response doesn't carry enough to patch the cache). */
  refetch?: boolean;
}) {
  const queryClient = useQueryClient();
  const setMenu = (fn: (m: AdminMenu) => AdminMenu) =>
    queryClient.setQueryData<AdminMenu>(MENU_KEY, (menu) => (menu ? fn(menu) : menu));

  return useMutation({
    mutationFn: options.request,
    onMutate: async (vars: TVars) => {
      await queryClient.cancelQueries({ queryKey: MENU_KEY });
      const previous = queryClient.getQueryData<AdminMenu>(MENU_KEY);
      if (options.optimistic && previous) setMenu((m) => options.optimistic!(m, vars));
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(MENU_KEY, context.previous);
      toast.error(options.errorTitle, { description: errorMessage(error) });
    },
    onSuccess: (result, vars) => options.onSuccess?.(result, vars, setMenu),
    onSettled: () => {
      if (options.refetch) void queryClient.invalidateQueries({ queryKey: MENU_KEY });
    },
  });
}

export function useMenuActions() {
  const { authFetch } = useAuth();

  const setAvailability = useMenuMutation({
    request: ({ id, isAvailable }: { id: string; isAvailable: boolean }) =>
      authFetch<AdminMenuItem>(`/admin/menu/items/${id}/availability`, {
        method: "PATCH",
        body: { isAvailable },
      }),
    optimistic: (menu, { id, isAvailable }) =>
      mapItems(menu, (i) => (i.id === id ? { ...i, isAvailable } : i)),
    onSuccess: (item) =>
      toast.success(item.isAvailable ? `${item.name} is back on the menu` : `${item.name} marked sold out`, {
        description: item.isAvailable ? undefined : "Guests no longer see it.",
      }),
    errorTitle: "Couldn't change availability",
  });

  const reorderCategories = useMenuMutation({
    request: (ids: string[]) =>
      authFetch<void>("/admin/menu/categories/order", { method: "PUT", body: { ids } }),
    optimistic: (menu, ids) => ({
      ...menu,
      categories: ids
        .map((id, index) => {
          const category = menu.categories.find((c) => c.id === id);
          return category ? { ...category, sortOrder: index } : null;
        })
        .filter((c): c is AdminMenuCategory => !!c),
    }),
    errorTitle: "Couldn't save the new order",
    refetch: true,
  });

  const reorderItems = useMenuMutation({
    request: ({ categoryId, ids }: { categoryId: string; ids: string[] }) =>
      authFetch<void>(`/admin/menu/categories/${categoryId}/items/order`, { method: "PUT", body: { ids } }),
    optimistic: (menu, { categoryId, ids }) => ({
      ...menu,
      categories: menu.categories.map((c) =>
        c.id === categoryId
          ? {
              ...c,
              items: ids
                .map((id, index) => {
                  const item = c.items.find((i) => i.id === id);
                  return item ? { ...item, sortOrder: index } : null;
                })
                .filter((i): i is AdminMenuItem => !!i),
            }
          : c,
      ),
    }),
    errorTitle: "Couldn't save the new order",
    refetch: true,
  });

  const createCategory = useMenuMutation({
    request: (name: string) =>
      authFetch<AdminMenuCategory>("/admin/menu/categories", { method: "POST", body: { name } }),
    onSuccess: (category, _vars, setMenu) => {
      setMenu((m) => ({ ...m, categories: [...m.categories, category] }));
      toast.success(`Added ${category.name}`);
    },
    errorTitle: "Couldn't add the category",
  });

  const updateCategory = useMenuMutation({
    request: ({ id, ...body }: { id: string; name?: string; isActive?: boolean }) =>
      authFetch<AdminMenuCategory>(`/admin/menu/categories/${id}`, { method: "PATCH", body }),
    optimistic: (menu, { id, ...patch }) => ({
      ...menu,
      categories: menu.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }),
    errorTitle: "Couldn't update the category",
  });

  const deleteCategory = useMenuMutation({
    request: (id: string) => authFetch<void>(`/admin/menu/categories/${id}`, { method: "DELETE" }),
    optimistic: (menu, id) => ({ ...menu, categories: menu.categories.filter((c) => c.id !== id) }),
    onSuccess: () => toast.success("Category deleted"),
    errorTitle: "Couldn't delete the category",
  });

  const archiveItem = useMenuMutation({
    request: (item: AdminMenuItem) => authFetch<void>(`/admin/menu/items/${item.id}`, { method: "DELETE" }),
    optimistic: (menu, item) => removeItem(menu, item.id),
    onSuccess: (_r, item) => toast.success(`${item.name} archived`, { description: "Past orders keep it in their history." }),
    errorTitle: "Couldn't archive the item",
  });

  return {
    setAvailability,
    reorderCategories,
    reorderItems,
    createCategory,
    updateCategory,
    deleteCategory,
    archiveItem,
  };
}
