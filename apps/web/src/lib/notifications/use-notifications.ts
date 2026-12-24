"use client";

import {
  SOCKET_EVENTS,
  type NotificationCreatedEvent,
  type NotificationList,
  type NotificationPreferences,
  type NotificationView,
} from "@snapdine/types";
import { toast } from "@snapdine/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime/realtime-provider";

export const NOTIFICATIONS_KEY = ["notifications"] as const;
const PREFS_KEY = ["notifications", "preferences"] as const;

/** Adds a just-arrived notification to the cached list (deduped), bumping the unread count. */
export function withNotification(list: NotificationList | undefined, n: NotificationView): NotificationList | undefined {
  if (!list) return list;
  if (list.items.some((i) => i.id === n.id)) return list;
  return { items: [n, ...list.items].slice(0, 30), unread: list.unread + (n.readAt ? 0 : 1) };
}

/** Marks one (or all, with id null) as read locally — the server confirms. */
export function markedRead(list: NotificationList | undefined, id: string | null): NotificationList | undefined {
  if (!list) return list;
  const now = new Date().toISOString();
  let cleared = 0;
  const items = list.items.map((i) => {
    if (i.readAt || (id && i.id !== id)) return i;
    cleared += 1;
    return { ...i, readAt: now };
  });
  return { items, unread: id ? Math.max(0, list.unread - cleared) : 0 };
}

/** The signed-in user's bell: live, optimistic, resynced on reconnect. */
export function useNotifications() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const { onReconnect } = useRealtime();

  const list = useQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: () => authFetch<NotificationList>("/notifications"),
    staleTime: 60_000,
  });

  useRealtimeEvent<NotificationCreatedEvent>(SOCKET_EVENTS.NOTIFICATION_CREATED, (event) => {
    queryClient.setQueryData<NotificationList>(NOTIFICATIONS_KEY, (prev) => withNotification(prev, event.notification));
  });
  useEffect(() => onReconnect(() => void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY })), [onReconnect, queryClient]);

  const markRead = useMutation({
    mutationFn: (id: string | null) =>
      authFetch<NotificationList>(id ? `/notifications/${id}/read` : "/notifications/read-all", { method: "POST" }),
    onMutate: (id) => {
      const previous = queryClient.getQueryData<NotificationList>(NOTIFICATIONS_KEY);
      queryClient.setQueryData(NOTIFICATIONS_KEY, markedRead(previous, id));
      return { previous };
    },
    onSuccess: (fresh) => queryClient.setQueryData(NOTIFICATIONS_KEY, fresh),
    onError: (error, _id, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(NOTIFICATIONS_KEY, ctx.previous);
      toast.error("Couldn't update notifications", { description: errorMessage(error) });
    },
  });

  return { list, markRead };
}

export function useNotificationPreferences() {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const prefs = useQuery({
    queryKey: PREFS_KEY,
    queryFn: () => authFetch<NotificationPreferences>("/notifications/preferences"),
  });
  const update = useMutation({
    mutationFn: (patch: Partial<NotificationPreferences>) =>
      authFetch<NotificationPreferences>("/notifications/preferences", { method: "PATCH", body: patch }),
    onSuccess: (fresh) => {
      queryClient.setQueryData(PREFS_KEY, fresh);
      toast.success("Alert settings saved");
    },
    onError: (error) => toast.error("Couldn't save", { description: errorMessage(error) }),
  });
  return { prefs, update };
}
