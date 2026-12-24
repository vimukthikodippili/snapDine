"use client";

import { SOCKET_EVENTS, type MenuItemUpdatedEvent } from "@snapdine/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { apiFetch } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime/realtime-provider";
import { patchStock, publicMenuKey, withoutItem, type PublicMenu } from "./public-menu";

/**
 * The guest-facing menu, kept live over whichever realtime connection the
 * screen has (staff or guest): a dish the kitchen 86es disappears at once,
 * anything else triggers a refetch, and a reconnect resyncs.
 */
export function useLiveMenu(restaurantId: string | undefined) {
  const queryClient = useQueryClient();
  const { onReconnect } = useRealtime();
  const key = publicMenuKey(restaurantId);

  const menu = useQuery({
    queryKey: key,
    queryFn: () => apiFetch<PublicMenu>(`/public/restaurants/${restaurantId}/menu`),
    enabled: !!restaurantId,
    staleTime: 60_000,
  });

  useRealtimeEvent<MenuItemUpdatedEvent>(SOCKET_EVENTS.MENU_ITEM_UPDATED, (event) => {
    if (!event.visible) {
      queryClient.setQueryData<PublicMenu>(key, (m) => (m ? withoutItem(m, event.menuItemId) : m));
    } else {
      // Stock changes (Module 10) show at once; the refetch confirms them.
      if (event.soldOut !== undefined || event.portionsLeft !== undefined) {
        queryClient.setQueryData<PublicMenu>(key, (m) =>
          m
            ? patchStock(m, event.menuItemId, {
                ...(event.soldOut !== undefined ? { soldOut: event.soldOut } : {}),
                ...(event.portionsLeft !== undefined ? { portionsLeft: event.portionsLeft } : {}),
              })
            : m,
        );
      }
      void queryClient.invalidateQueries({ queryKey: key });
    }
  });
  useEffect(
    () => onReconnect(() => void queryClient.invalidateQueries({ queryKey: key })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key is derived from restaurantId
    [onReconnect, queryClient, restaurantId],
  );

  return menu;
}

/** Staff ordering on a guest's behalf (Module 5): the same menu guests see. */
export function useStaffMenu() {
  const { user } = useAuth();
  return useLiveMenu(user?.restaurantId ?? undefined);
}
