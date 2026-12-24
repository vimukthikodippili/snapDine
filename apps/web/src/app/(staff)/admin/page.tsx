"use client";

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FloorPlanGrid,
  PageHeader,
  Skeleton,
  StatCard,
  formatMoney,
} from "@snapdine/ui";
import { ArrowRight, Banknote, ChefHat, PartyPopper, ReceiptText, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { SalesChart } from "@/components/charts/sales-chart";
import { TopItemsChart } from "@/components/charts/top-items-chart";
import { OrderList, useLiveOrders } from "@/components/orders/live-orders";
import { useMyRestaurant } from "@/components/staff/admin-sidebar";
import { useAuth } from "@/lib/auth/auth-context";
import { addDays, localToday, useSales, useTodayReport, useTopItems } from "@/lib/reports/use-reports";
import { useLiveFloor } from "@/lib/tables/use-live-floor";
import { RecentReviews } from "@/components/reviews/recent-reviews";
import { LowStockBanner, LowStockWidget } from "@/components/inventory/low-stock-dashboard";
import { SetupChecklist } from "./setup-checklist";

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function Dashboard() {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const restaurant = useMyRestaurant();
  const currency = restaurant.data?.currency ?? "INR";
  const today = localToday(restaurant.data?.timezone ?? "Asia/Kolkata");
  const week = { from: addDays(today, -6), to: today };

  const report = useTodayReport();
  const { floor, tables, recentlyChanged } = useLiveFloor();
  const orders = useLiveOrders();
  const topToday = useTopItems({ from: today, to: today }, 5);
  const sales = useSales(week, "day");

  const r = report.data;
  const cook = r?.averageCookMinutes;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greeting()}, ${user?.firstName ?? "there"}`}
        description={
          restaurant.data
            ? `${restaurant.data.name} · ${new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}`
            : undefined
        }
      />

      {searchParams.get("welcome") === "1" && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-tone-success/30 bg-tone-success-subtle p-4 text-tone-success-foreground animate-fade-in-up">
          <div className="flex gap-3">
            <PartyPopper className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div>
              <p className="font-semibold">Welcome to SnapDine — your restaurant is ready.</p>
              <p className="text-sm">Follow the steps below to start taking orders.</p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={() => router.replace("/admin")}>
            Dismiss
          </Button>
        </div>
      )}

      <SetupChecklist />
      <LowStockBanner />

      <section aria-label="Today at a glance" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Order value today"
          icon={Banknote}
          loading={report.isPending}
          value={r ? formatMoney(r.orderValue.value, currency) : "—"}
          changePercent={r?.orderValue.changePercent}
          comparisonLabel="vs same day last week"
        />
        <StatCard
          label="Orders today"
          icon={ReceiptText}
          loading={report.isPending}
          value={r?.orderCount.value ?? "—"}
          changePercent={r?.orderCount.changePercent}
          comparisonLabel="vs same day last week"
        />
        <StatCard
          label="Average order"
          icon={ShoppingBag}
          loading={report.isPending}
          value={r ? formatMoney(r.averageOrderValue.value, currency) : "—"}
          changePercent={r?.averageOrderValue.changePercent}
          comparisonLabel="vs same day last week"
        />
        <StatCard
          label="Average cook time"
          icon={ChefHat}
          loading={report.isPending}
          value={cook && cook.value > 0 ? `${Math.round(cook.value)} min` : "—"}
          changePercent={cook?.changePercent}
          comparisonLabel="vs same day last week"
          invert
        />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
            <div className="space-y-1.5">
              <CardTitle>Live floor</CardTitle>
              <CardDescription>
                {r ? `${r.openTables} of ${tables.length} tables in use` : "Updates as guests scan, order and pay"}
              </CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/admin/tables">
                Open floor <ArrowRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            {floor.isPending ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-[5.5rem] rounded-xl" />
                ))}
              </div>
            ) : tables.length ? (
              <FloorPlanGrid
                tables={tables}
                compact
                flat
                highlightIds={recentlyChanged}
                onTableClick={() => router.push("/admin/tables")}
              />
            ) : (
              <div className="flex flex-col items-center gap-3 py-8 text-center text-sm text-muted-foreground">
                No tables yet.
                <Button asChild size="sm">
                  <Link href="/admin/tables?view=manage">Add tables</Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
            <div className="space-y-1.5">
              <CardTitle>Latest orders</CardTitle>
              <CardDescription>Live, newest first</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/admin/orders">
                All <ArrowRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <OrderList orders={orders.orders} freshIds={orders.freshIds} currency={currency} loading={orders.query.isPending} limit={7} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
            <div className="space-y-1.5">
              <CardTitle>Last 7 days</CardTitle>
              <CardDescription>Excludes cancelled orders</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/admin/reports">
                Reports <ArrowRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <SalesChart points={sales.data ?? []} granularity="day" currency={currency} loading={sales.isPending} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Best sellers today</CardTitle>
            <CardDescription>By quantity sold</CardDescription>
          </CardHeader>
          <CardContent>
            {topToday.isPending ? (
              <Skeleton className="h-48 w-full" />
            ) : (
              <TopItemsChart items={topToday.data ?? []} currency={currency} />
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <RecentReviews />
        <LowStockWidget />
      </div>
    </div>
  );
}

export default function AdminHomePage() {
  return (
    <Suspense>
      <Dashboard />
    </Suspense>
  );
}
