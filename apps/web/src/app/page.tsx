import { TableStatus } from "@snapdine/types";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Logo,
  TableStatusBadge,
} from "@snapdine/ui";
import { MapPinned,
  ArrowRight,
  ChefHat,
  LayoutGrid,
  QrCode,
  ShieldCheck,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { MarketingHeader } from "@/components/marketing-header";

const FEATURES = [
  {
    icon: QrCode,
    title: "Scan & order",
    description:
      "Guests scan the code on their table and order straight from their phone — no app, no sign-up, no waiting for a menu.",
  },
  {
    icon: LayoutGrid,
    title: "Live floor view",
    description:
      "Every table's status updates the moment it changes, so staff always know who's waiting, eating or ready to pay.",
  },
  {
    icon: ChefHat,
    title: "Kitchen in sync",
    description:
      "Orders land on the kitchen display instantly — no handwritten tickets, no lost orders, fewer mistakes.",
  },
] as const;

const DEMO_TABLES: Array<{ label: string; status: TableStatus; guests: number }> = [
  { label: "T1", status: TableStatus.AVAILABLE, guests: 0 },
  { label: "T2", status: TableStatus.ORDERED, guests: 4 },
  { label: "T3", status: TableStatus.READY_TO_SERVE, guests: 2 },
  { label: "T4", status: TableStatus.NEEDS_BILL, guests: 3 },
  { label: "T5", status: TableStatus.OCCUPIED, guests: 2 },
  { label: "T6", status: TableStatus.CLEANING, guests: 0 },
];

function FloorPreview() {
  return (
    <Card className="relative overflow-hidden p-5 sm:p-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">Main floor</p>
          <p className="text-xs text-muted-foreground">Friday, dinner service</p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-tone-success-foreground">
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-tone-success opacity-75 motion-reduce:hidden" />
            <span className="relative inline-flex size-2 rounded-full bg-tone-success" />
          </span>
          Live
        </span>
      </div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {DEMO_TABLES.map((table) => (
          <li
            key={table.label}
            className="flex flex-col gap-3 rounded-lg border bg-background p-3"
          >
            <div className="flex items-baseline justify-between">
              <span className="text-lg font-bold tabular">{table.label}</span>
              <span className="text-xs text-muted-foreground">
                {table.guests ? `${table.guests} guests` : "—"}
              </span>
            </div>
            <TableStatusBadge status={table.status} className="self-start" />
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <MarketingHeader />

      <main className="flex-1">
        <section className="bg-brand-glow">
          <div className="container grid items-center gap-12 py-16 sm:py-24 lg:grid-cols-2">
            <div className="space-y-6 animate-fade-in-up">
              <span className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
                <Zap className="size-3.5 text-primary" aria-hidden />
                QR ordering &amp; POS for modern restaurants
              </span>
              <h1 className="text-balance text-4xl font-extrabold tracking-tight sm:text-5xl lg:text-6xl">
                Scan. Order. <span className="text-primary">Dine.</span>
              </h1>
              <p className="max-w-xl text-balance text-lg text-muted-foreground">
                SnapDine turns every table into an ordering point and keeps your
                floor, kitchen and front-of-house in perfect sync — in real time.
              </p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button asChild size="lg">
                  <Link href="/register">
                    Register your restaurant <ArrowRight />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outline">
                  <Link href="/login">Staff login</Link>
                </Button>
              </div>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <ShieldCheck className="size-4 text-tone-success" aria-hidden />
                Signed, expiring QR codes — tables can&apos;t be spoofed.
              </p>
            </div>
            <div className="animate-fade-in-up [animation-delay:120ms]">
              <FloorPreview />
            </div>
          </div>
        </section>

        <section className="container pt-16 sm:pt-20">
          <Link
            href="/restaurants"
            className="group flex flex-col items-start gap-4 rounded-3xl border bg-card p-6 shadow-sm transition hover:shadow-soft sm:flex-row sm:items-center sm:p-8"
          >
            <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-tone-success-subtle text-tone-success-foreground">
              <MapPinned className="size-7" aria-hidden />
            </span>
            <span className="flex-1 space-y-1">
              <span className="block text-2xl font-bold tracking-tight">Discover restaurants near you</span>
              <span className="block text-muted-foreground">
                Real menus, honest reviews — and a live green dot when a table is free right now.
              </span>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-primary">
              Explore <ArrowRight className="size-4 transition group-hover:translate-x-0.5" aria-hidden />
            </span>
          </Link>
        </section>

        <section className="container py-16 sm:py-20">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight">
              Everything your team needs, nothing it doesn&apos;t
            </h2>
            <p className="mt-3 text-muted-foreground">
              One product for owners, waiters, the kitchen and your guests.
            </p>
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, description }) => (
              <Card key={title} className="transition-shadow hover:shadow-md">
                <CardHeader>
                  <div className="mb-2 flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Icon className="size-5" aria-hidden />
                  </div>
                  <CardTitle>{title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <CardDescription className="text-base">
                    {description}
                  </CardDescription>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="container flex flex-col items-center justify-between gap-4 py-8 text-sm text-muted-foreground sm:flex-row">
          <Logo className="opacity-80" />
          <p>© {new Date().getFullYear()} SnapDine. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
