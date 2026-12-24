import { Button, EmptyState } from "@snapdine/ui";
import { Store } from "lucide-react";
import Link from "next/link";
import { MarketingHeader } from "@/components/marketing-header";

export default function RestaurantNotFound() {
  return (
    <div className="min-h-dvh bg-background">
      <MarketingHeader />
      <main className="container py-20">
        <EmptyState
          icon={<Store />}
          title="We couldn’t find that restaurant"
          description="It may have moved or isn’t listed on SnapDine right now."
          action={
            <Button asChild>
              <Link href="/restaurants">Explore restaurants</Link>
            </Button>
          }
        />
      </main>
    </div>
  );
}
