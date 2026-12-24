import { BillingStatus, type AuthUserProfile, type BillingStatusSummary } from "@snapdine/types";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RestaurantUnavailable, UNAVAILABLE_COPY } from "@/components/guest/restaurant-unavailable";
import { BillingGate } from "./billing-gate";

let pathname = "/admin";
let statusData: BillingStatusSummary | undefined;

vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/lib/billing/use-billing", () => ({ useBillingStatus: () => ({ data: statusData }) }));

const owner = { id: "u1", role: "RESTAURANT_ADMIN", isOwner: true, restaurantId: "r1", email: "o@x.test" } as AuthUserProfile;
const waiter = { id: "u2", role: "WAITER", isOwner: false, restaurantId: "r1", email: "w@x.test" } as AuthUserProfile;

const status = (over: Partial<BillingStatusSummary>): BillingStatusSummary => ({
  status: BillingStatus.ACTIVE,
  hasAccess: true,
  planName: "Pro",
  trialEndsAt: null,
  graceEndsAt: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  ...over,
});

const renderGate = (user: AuthUserProfile) =>
  render(
    <BillingGate user={user} onLogout={() => {}}>
      <p>Screen content</p>
    </BillingGate>,
  );

beforeEach(() => {
  pathname = "/admin";
  statusData = undefined;
});

describe("BillingGate", () => {
  it("never blocks while the status is unknown", () => {
    renderGate(owner);
    expect(screen.getByText("Screen content")).toBeInTheDocument();
  });

  it("shows the page untouched when the subscription is fine", () => {
    statusData = status({});
    renderGate(owner);
    expect(screen.getByText("Screen content")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("adds a payment-failed alert while past due, with the fix button for the owner", () => {
    statusData = status({ status: BillingStatus.PAST_DUE, graceEndsAt: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    renderGate(owner);
    expect(screen.getByRole("alert")).toHaveTextContent("Payment failed");
    expect(screen.getByRole("link", { name: "Update payment method" })).toHaveAttribute("href", "/admin/settings/billing");
    expect(screen.getByText("Screen content")).toBeInTheDocument();
  });

  it("locks a suspended restaurant for staff, with no billing button", () => {
    statusData = status({ status: BillingStatus.SUSPENDED, hasAccess: false });
    renderGate(waiter);
    expect(screen.queryByText("Screen content")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /paused for this restaurant/i })).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("locks for the owner too, but sends them to billing — and lets the billing page through", () => {
    statusData = status({ status: BillingStatus.SUSPENDED, hasAccess: false });
    const { unmount } = renderGate(owner);
    expect(screen.getByRole("link", { name: "Go to billing" })).toHaveAttribute("href", "/admin/settings/billing");
    unmount();

    pathname = "/admin/settings/billing";
    renderGate(owner);
    expect(screen.getByText("Screen content")).toBeInTheDocument();
  });
});

describe("guest unavailable view", () => {
  it("is calm and never mentions billing to diners", () => {
    const { container } = render(<RestaurantUnavailable restaurantName="Demo Bistro" />);
    expect(screen.getByText(/isn’t taking orders right now/)).toBeInTheDocument();
    const text = (container.textContent ?? "") + UNAVAILABLE_COPY.title + UNAVAILABLE_COPY.description;
    expect(text).not.toMatch(/bill|subscri|payment|suspend|plan|overdue|past due|cancel/i);
  });
});
