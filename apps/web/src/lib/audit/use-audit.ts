"use client";

import {
  SOCKET_EVENTS,
  type AuditCreatedEvent,
  type AuditEntryDetail,
  type AuditPage,
  type AuditPerson,
} from "@snapdine/types";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";
import { useRealtimeEvent } from "@/lib/realtime/realtime-provider";
import { toApiQuery, type AuditFilters } from "./audit-ui";

// Module 12 data layer. Everything sits under one key so "show new
// activity" refreshes the whole feature at once.
export const AUDIT_KEY = ["audit"] as const;
export type AuditFeedScope = "restaurant" | "mine";

const retry = (count: number, error: unknown) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2;

/**
 * The timeline: keyset pages, newest first. Opening the log is itself an
 * audited event, so automatic refreshes ask with `live=true` (and later
 * pages carry a cursor) to avoid logging a "viewed" entry for each.
 */
export function useAuditFeed(filters: AuditFilters, scope: AuditFeedScope = "restaurant") {
  const { authFetch } = useAuth();
  const silent = useRef(false);
  const base = scope === "mine" ? "/me/activity" : "/admin/audit-log";
  const query = useInfiniteQuery({
    queryKey: [...AUDIT_KEY, "feed", scope, filters],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = toApiQuery(filters, new Date(), pageParam);
      const live = silent.current && !pageParam ? "&live=true" : "";
      silent.current = false;
      return authFetch<AuditPage>(`${base}?${qs}${live}`);
    },
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry,
  });
  /** Refetch from the top without logging a fresh "opened the log". */
  const refreshSilently = useCallback(() => {
    silent.current = true;
    return query.refetch();
  }, [query]);
  return { ...query, refreshSilently };
}

/**
 * New entries while the page is open. The socket event carries no content
 * (the API applies the viewer's category scope), only how many arrived.
 * With `live` on and the reader at the top, the list refreshes itself;
 * otherwise a calm "N new" pill waits for them, so nothing moves under
 * their eyes.
 */
export function useAuditLive({
  live,
  atTop,
  refresh,
}: {
  live: boolean;
  atTop: () => boolean;
  refresh: () => unknown;
}) {
  const [pending, setPending] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const onCreated = useCallback(
    (event: AuditCreatedEvent) => {
      if (!live) return;
      if (atTop()) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => void refresh(), 600);
      } else {
        setPending((n) => n + event.ids.length);
      }
    },
    [live, atTop, refresh],
  );
  useRealtimeEvent<AuditCreatedEvent>(SOCKET_EVENTS.AUDIT_CREATED, onCreated);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!live) setPending(0);
  }, [live]);
  const showNew = useCallback(() => {
    setPending(0);
    return refresh();
  }, [refresh]);
  return { pending, showNew };
}

export function useAuditEntry(id: string | null) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: [...AUDIT_KEY, "entry", id],
    queryFn: () => authFetch<AuditEntryDetail>(`/admin/audit-log/${encodeURIComponent(id!)}`),
    enabled: !!id,
    staleTime: Infinity, // entries never change
    retry,
  });
}

export function useAuditPeople({ enabled = true }: { enabled?: boolean } = {}) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: [...AUDIT_KEY, "people"],
    queryFn: () => authFetch<AuditPerson[]>("/admin/audit-log/people"),
    staleTime: 5 * 60_000,
    retry,
    enabled,
  });
}

/** "History of this item": every entry about one menu item, table, person… */
export function useEntityHistory(entityType: string | null, entityId: string | null) {
  const { authFetch } = useAuth();
  return useQuery({
    queryKey: [...AUDIT_KEY, "entity", entityType, entityId],
    queryFn: () =>
      authFetch<AuditPage>(
        `/admin/audit-log/entity/${encodeURIComponent(entityType!)}/${encodeURIComponent(entityId!)}?limit=50`,
      ),
    enabled: !!entityType && !!entityId,
    staleTime: 30_000,
    retry,
  });
}

/** Clears cached pages (e.g. after the owner changes who can see what). */
export function useInvalidateAudit() {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries({ queryKey: AUDIT_KEY }), [queryClient]);
}
