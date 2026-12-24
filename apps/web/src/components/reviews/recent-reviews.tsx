"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, Skeleton } from "@snapdine/ui";
import { useQuery } from "@tanstack/react-query";
import { MessageSquareQuote, Star } from "lucide-react";
import { useAuth } from "@/lib/auth/auth-context";

interface AdminReview {
  id: string;
  rating: number;
  comment: string | null;
  tableLabel: string | null;
  createdAt: string;
  dishes: Array<{ name: string; rating: number; comment: string | null }>;
}

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={n <= value ? "size-4 fill-amber-400 text-amber-400" : "size-4 text-muted-foreground/30"}
          aria-hidden
        />
      ))}
    </span>
  );
}

// What guests said after their meal (Module 6). Comments are plain text —
// rendered as text, never HTML.
export function RecentReviews() {
  const { authFetch } = useAuth();
  const reviews = useQuery({
    queryKey: ["admin-reviews"],
    queryFn: () => authFetch<AdminReview[]>("/admin/reviews?limit=5"),
    refetchInterval: 60_000,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent reviews</CardTitle>
        <CardDescription>From guests’ phones after their meal</CardDescription>
      </CardHeader>
      <CardContent>
        {reviews.isPending && <Skeleton className="h-40 w-full" />}
        {reviews.data?.length === 0 && (
          <EmptyState
            icon={<MessageSquareQuote />}
            title="No reviews yet"
            description="Guests are invited to rate their meal once it has been served."
          />
        )}
        {!!reviews.data?.length && (
          <ul className="divide-y">
            {reviews.data.map((r) => (
              <li key={r.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-3">
                  <Stars value={r.rating} />
                  <span className="text-xs text-muted-foreground">
                    {r.tableLabel ? `Table ${r.tableLabel} · ` : ""}
                    {new Date(r.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                  </span>
                </div>
                {r.comment && <p className="text-sm">“{r.comment}”</p>}
                {r.dishes.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {r.dishes.map((d) => `${d.name} ${d.rating}★`).join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
