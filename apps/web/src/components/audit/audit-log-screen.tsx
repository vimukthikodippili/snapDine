"use client";

import type { AuditSavedViewKey } from "@snapdine/types";
import { Button, EmptyState, ErrorState, Label, PageHeader, Switch } from "@snapdine/ui";
import { ArrowUp, History, Lock, ScrollText, ShieldOff, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { ApiError, errorMessage } from "@/lib/api-client";
import { EMPTY_FILTERS, activeFilterCount, filtersFromParams, filtersToParams, type AuditFilters } from "@/lib/audit/audit-ui";
import { useAuditFeed, useAuditLive, useAuditPeople, type AuditFeedScope } from "@/lib/audit/use-audit";
import { useAuth } from "@/lib/auth/auth-context";
import { AuditDrawer } from "./audit-drawer";
import { AuditFilterBar, SavedViews } from "./audit-filter-bar";
import { AuditTimeline, AuditTimelineSkeleton } from "./audit-timeline";

const COPY: Record<AuditFeedScope, { title: string; description: string; empty: string }> = {
  restaurant: {
    title: "Activity log",
    description: "Who changed what, and when, across your restaurant.",
    empty: "When your team changes prices, takes refunds or signs in, it shows up here.",
  },
  mine: {
    title: "My activity",
    description: "Everything you've done in the last 30 days.",
    empty: "Your sign-ins, sales and changes will show up here.",
  },
};

export function AuditLogScreen({ scope = "restaurant" }: { scope?: AuditFeedScope }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();
  const restaurantWide = scope === "restaurant";
  const copy = COPY[scope];

  const filters = useMemo(() => filtersFromParams(params), [params]);
  const entryId = params.get("entry");
  const about = params.get("about");

  // Filters live in the URL: shareable, and Back works.
  const navigate = useCallback(
    (next: AuditFilters, extra: { entry?: string | null; about?: string | null } = {}) => {
      const p = filtersToParams(next);
      const entry = extra.entry === undefined ? entryId : extra.entry;
      const label = extra.about === undefined ? about : extra.about;
      if (entry) p.set("entry", entry);
      if (label && next.entityId) p.set("about", label);
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [about, entryId, pathname, router],
  );
  const setFilters = useCallback((next: AuditFilters) => navigate(next, { entry: null }), [navigate]);
  const openEntry = useCallback((id: string) => navigate(filters, { entry: id }), [filters, navigate]);

  const feed = useAuditFeed(filters, scope);
  const people = useAuditPeople({ enabled: restaurantWide });
  const entries = useMemo(() => feed.data?.pages.flatMap((p) => p.items) ?? [], [feed.data]);
  const firstPage = feed.data?.pages[0];

  const [live, setLive] = useState(true);
  const atTop = useCallback(() => window.scrollY < 160, []);
  const { refreshSilently } = feed;
  const { pending, showNew } = useAuditLive({ live, atTop, refresh: refreshSilently });

  const denied = feed.error instanceof ApiError && feed.error.status === 403;
  const filtered = activeFilterCount(filters) > 0;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={
          <div className="flex items-center gap-2 rounded-full border bg-card px-3 py-1.5">
            <Switch id="audit-live" checked={live} onCheckedChange={setLive} aria-describedby="audit-live-hint" />
            <Label htmlFor="audit-live" className="cursor-pointer text-sm">
              Live
            </Label>
            <span id="audit-live-hint" className="sr-only">
              New activity appears as it happens
            </span>
          </div>
        }
      />

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Lock className="size-3.5 shrink-0" aria-hidden />
        Audit entries can&apos;t be changed or deleted — not by your team, and not by SnapDine.
      </p>

      {restaurantWide && (
        <SavedViews
          value={filters.view}
          onChange={(view: AuditSavedViewKey | null) => setFilters({ ...filters, view })}
        />
      )}
      <AuditFilterBar filters={filters} onChange={setFilters} people={people.data} showPeople={restaurantWide} />

      {filters.entityId && (
        <div className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm">
          <History className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            Showing the history of <strong className="font-semibold">{about ?? "one item"}</strong>
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate({ ...filters, entityType: null, entityId: null }, { about: null })}
          >
            <X aria-hidden /> Show everything
          </Button>
        </div>
      )}

      {pending > 0 && (
        <div className="sticky top-3 z-20 flex justify-center">
          <Button
            size="sm"
            className="rounded-full shadow-soft"
            onClick={() => {
              window.scrollTo({ top: 0, behavior: "smooth" });
              void showNew();
            }}
          >
            <ArrowUp aria-hidden /> {pending} new {pending === 1 ? "entry" : "entries"}
          </Button>
        </div>
      )}

      {feed.isPending ? (
        <AuditTimelineSkeleton />
      ) : denied && !restaurantWide ? (
        <ErrorState
          tone="warning"
          icon={<ShieldOff />}
          title="Activity history isn't available for this account"
          description="It's kept for restaurant staff accounts."
        />
      ) : denied ? (
        <ErrorState
          tone="warning"
          icon={<ShieldOff />}
          title="You can't open the activity log"
          description="Only the owner, and managers the owner allows, can see it. Your own activity is always available."
          action={
            <Button asChild variant="outline">
              <Link href="/me/activity">See my activity</Link>
            </Button>
          }
        />
      ) : feed.isError ? (
        <ErrorState
          title="Couldn't load the activity log"
          description={errorMessage(feed.error)}
          action={<Button onClick={() => feed.refetch()}>Try again</Button>}
        />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={<ScrollText />}
          title={filtered ? "Nothing matches these filters" : "No activity yet"}
          description={filtered ? "Try a longer time range or fewer filters." : copy.empty}
          action={
            filtered ? (
              <Button variant="outline" onClick={() => setFilters(EMPTY_FILTERS)}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <AuditTimeline
          entries={entries}
          onOpen={openEntry}
          selectedId={entryId}
          hasMore={!!feed.hasNextPage}
          loadingMore={feed.isFetchingNextPage}
          onLoadMore={() => void feed.fetchNextPage()}
        />
      )}

      {firstPage && !feed.hasNextPage && entries.length > 0 && restaurantWide && (
        <p className="rounded-xl border border-dashed px-4 py-3 text-center text-sm text-muted-foreground">
          Your plan keeps {firstPage.retentionDays} days of activity.
          {user?.isOwner && (
            <>
              {" "}
              Need more?{" "}
              <Link href="/admin/settings/billing" className="font-medium text-primary underline-offset-4 hover:underline">
                See plans
              </Link>
            </>
          )}
        </p>
      )}

      {restaurantWide && (
        <AuditDrawer
          entryId={entryId}
          onClose={() => navigate(filters, { entry: null })}
          onOpenEntry={openEntry}
          onShowHistory={(entity) =>
            navigate({ ...filters, view: null, entityType: entity.type, entityId: entity.id }, {
              entry: null,
              about: entity.label,
            })
          }
        />
      )}
    </div>
  );
}
