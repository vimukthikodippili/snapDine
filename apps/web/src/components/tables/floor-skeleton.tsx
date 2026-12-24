import { Skeleton } from "@snapdine/ui";

export function FloorSkeleton() {
  return (
    <div className="space-y-5" aria-busy aria-label="Loading tables">
      <Skeleton className="h-10 w-full" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-[8.5rem] rounded-xl" />
        ))}
      </div>
    </div>
  );
}
