import { TableStatus } from "@snapdine/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  FloorPlanGrid,
  FormField,
  Input,
  Logo,
  PageHeader,
  Skeleton,
  TableStatusBadge,
} from "@snapdine/ui";
import { Inbox, ScanLine } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ThemeToggle } from "@/components/theme-toggle";

export const metadata: Metadata = { title: "Design system", robots: { index: false } };

// Living reference for the shared design system — check new components and
// token changes here in light and dark mode. Development only.
export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();

  const swatches = [
    ["bg-primary", "Primary"],
    ["bg-secondary", "Secondary"],
    ["bg-muted", "Muted"],
    ["bg-accent", "Accent"],
    ["bg-destructive", "Destructive"],
    ["bg-tone-success", "Success"],
    ["bg-tone-warning", "Warning"],
    ["bg-tone-danger", "Danger"],
    ["bg-tone-neutral", "Neutral"],
  ] as const;

  return (
    <main className="container space-y-10 py-10">
      <PageHeader
        title="Design system"
        description="Tokens and components shared by every SnapDine surface."
        actions={<ThemeToggle />}
      />

      <Section title="Brand">
        <Logo />
      </Section>

      <Section title="Color tokens">
        <div className="grid grid-cols-3 gap-4 sm:grid-cols-5 lg:grid-cols-9">
          {swatches.map(([className, label]) => (
            <div key={label} className="space-y-2">
              <div className={`h-14 rounded-lg border ${className}`} />
              <p className="text-xs font-medium">{label}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Table status (shared color language)">
        <div className="flex flex-wrap gap-2">
          {Object.values(TableStatus).map((status) => (
            <TableStatusBadge key={status} status={status} />
          ))}
        </div>
      </Section>

      <Section title="Floor plan tiles">
        <FloorPlanGrid
          tables={Object.values(TableStatus).map((status, index) => ({
            id: status,
            label: `T${index + 1}`,
            capacity: 4,
            section: index < 3 ? null : "Patio",
            sortOrder: index,
            status,
            statusChangedAt: new Date(Date.now() - (index + 1) * 7 * 60_000).toISOString(),
            assignedWaiter: index % 2 ? { id: "w", name: "Wendy Waiter" } : null,
            activeOrderCount: status === TableStatus.ORDERED ? 2 : 0,
          }))}
          highlightIds={new Set([TableStatus.NEEDS_BILL])}
        />
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap gap-3">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button loading>Saving…</Button>
        </div>
      </Section>

      <Section title="Badges">
        <div className="flex flex-wrap gap-2">
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="success">Success</Badge>
          <Badge variant="warning">Warning</Badge>
          <Badge variant="danger">Danger</Badge>
          <Badge variant="neutral">Neutral</Badge>
        </div>
      </Section>

      <Section title="Form field">
        <div className="grid max-w-xl gap-5 sm:grid-cols-2">
          <FormField id="demo-ok" label="Email" hint="We'll never share it.">
            <Input placeholder="you@restaurant.com" />
          </FormField>
          <FormField id="demo-error" label="Email" error="Enter a valid email address">
            <Input defaultValue="not-an-email" />
          </FormField>
        </div>
      </Section>

      <Section title="Card & skeleton">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Card title</CardTitle>
              <CardDescription>Supporting description text.</CardDescription>
            </CardHeader>
            <CardContent>Content</CardContent>
          </Card>
          <Card className="space-y-3 p-6">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </Card>
        </div>
      </Section>

      <Section title="States">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <EmptyState
              icon={<Inbox />}
              title="No orders yet"
              description="New orders appear here the moment guests place them."
            />
          </Card>
          <Card>
            <ErrorState
              tone="warning"
              icon={<ScanLine />}
              title="This QR code has expired"
              description="Please ask a member of staff to rescan."
            />
          </Card>
        </div>
      </Section>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}
