"use client";

import { ErrorCode, REVIEW_COMMENT_MAX } from "@snapdine/types";
import { Button, EmptyState, ErrorState, Skeleton, Textarea, cn, toast } from "@snapdine/ui";
import { Heart, Star, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useGuest } from "@/lib/guest/guest-context";
import { useReviewState, useSubmitReview } from "@/lib/guest/use-guest-api";

const WORDS = ["", "Not great", "Could be better", "Good", "Really good", "Loved it!"];

/** Big, thumb-friendly stars; arrow keys work too (radio group semantics). */
export function StarRating({
  value,
  onChange,
  label,
  size = "lg",
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  size?: "lg" | "sm";
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n === 1 ? "" : "s"}`}
          onClick={() => onChange(n)}
          className={cn(
            "grid place-items-center rounded-full transition active:scale-90",
            size === "lg" ? "size-12" : "size-9",
          )}
        >
          <Star
            className={cn(
              size === "lg" ? "size-9" : "size-6",
              n <= value ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40",
            )}
            aria-hidden
          />
        </button>
      ))}
    </div>
  );
}

export function GuestReview() {
  const { base } = useGuest();
  const state = useReviewState();
  const submit = useSubmitReview();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [dishes, setDishes] = useState<Record<string, number>>({});

  if (state.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40 rounded-3xl" />
      </div>
    );
  }
  if (state.isError || !state.data) {
    return (
      <ErrorState
        title="Couldn’t load the review"
        description={errorMessage(state.error)}
        action={<Button onClick={() => state.refetch()}>Try again</Button>}
      />
    );
  }
  if (state.data.submitted) {
    return (
      <div className="mx-auto max-w-sm space-y-4 py-10 text-center" role="status">
        <Heart className="mx-auto size-16 fill-primary text-primary motion-safe:animate-in motion-safe:zoom-in-50" aria-hidden />
        <h1 className="text-2xl font-bold">Thank you!</h1>
        <p className="text-muted-foreground">Your review helps the kitchen — and other guests choose.</p>
        <Button asChild variant="outline">
          <Link href={`${base}/menu`}>Back to the menu</Link>
        </Button>
      </div>
    );
  }
  if (!state.data.reviewable) {
    return (
      <EmptyState
        icon={<UtensilsCrossed />}
        title="Enjoy your meal first"
        description="You can rate your food once it has been served to your table."
        action={
          <Button asChild variant="outline">
            <Link href={`${base}/status`}>See my orders</Link>
          </Button>
        }
      />
    );
  }

  const send = () =>
    submit.mutate(
      {
        rating,
        comment: comment.trim() || undefined,
        dishes: Object.entries(dishes).map(([menuItemId, value]) => ({ menuItemId, rating: value })),
      },
      {
        onError: (error) => {
          if (error instanceof ApiError && error.code === ErrorCode.REVIEW_ALREADY_SUBMITTED) {
            void state.refetch();
            return;
          }
          toast.error("Couldn’t send your review", { description: errorMessage(error) });
        },
      },
    );

  return (
    <div className="space-y-6 pb-20">
      <h1 className="text-2xl font-bold tracking-tight">How was your meal?</h1>

      <section className="space-y-2 rounded-3xl border bg-card p-5 text-center">
        <p className="font-semibold">Overall</p>
        <div className="flex justify-center">
          <StarRating value={rating} onChange={setRating} label="Overall rating" />
        </div>
        <p className="h-5 text-sm font-medium text-muted-foreground" aria-live="polite">
          {WORDS[rating]}
        </p>
      </section>

      {state.data.dishes.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold">Rate the dishes <span className="font-normal text-muted-foreground">(optional)</span></h2>
          <ul className="divide-y rounded-2xl border bg-card">
            {state.data.dishes.map((dish) => (
              <li key={dish.menuItemId} className="flex items-center gap-3 p-3">
                {dish.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- restaurant-hosted photos
                  <img src={dish.photoUrl} alt="" className="size-12 rounded-lg object-cover" />
                ) : (
                  <span className="grid size-12 place-items-center rounded-lg bg-muted text-lg font-bold text-muted-foreground">
                    {dish.name.slice(0, 1)}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{dish.name}</span>
                <StarRating
                  size="sm"
                  label={`Rating for ${dish.name}`}
                  value={dishes[dish.menuItemId] ?? 0}
                  onChange={(value) => setDishes((d) => ({ ...d, [dish.menuItemId]: value }))}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <label htmlFor="review-comment" className="font-semibold">
          Anything to add? <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Textarea
          id="review-comment"
          rows={3}
          maxLength={REVIEW_COMMENT_MAX}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="What did you love? What could be better?"
        />
      </section>

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 px-4 pb-3">
        <Button
          size="lg"
          className="mx-auto flex h-14 w-full max-w-xl text-base shadow-lg"
          disabled={!rating}
          loading={submit.isPending}
          onClick={send}
        >
          {rating ? "Send review" : "Tap a star to rate"}
        </Button>
      </div>
    </div>
  );
}
