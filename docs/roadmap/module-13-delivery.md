# Module 13 — Delivery (Uber-style)

> **Status: LATER — do not build yet.** This document records the design so the
> feature can be added without reworking today's data model. Nothing here is
> implemented beyond the reserved schema fields and the guard tests listed
> below.

## 1. Scope

A customer browses the Marketplace (`/restaurants`, `/restaurants/[slug]`),
chooses **Delivery** instead of dining in, pays online, and follows a rider on a
live map until the food arrives.

**Out of scope:** third-party aggregators (Swiggy, Zomato, Uber Eats),
multi-restaurant baskets, and scheduled or advance orders.

## 2. What already exists (verified 2026-12-24)

| Needed for delivery | Where it is today |
|---|---|
| Order type with `DELIVERY` (default `DINE_IN`) | `enum OrderType` + `Order.orderType` in `apps/api/prisma/schema.prisma`; `OrderType` in `packages/types/src/enums.ts` |
| Delivery address, pin and fee | `Order.deliveryAddressLine1/2`, `deliveryCity`, `deliveryPostalCode`, `deliveryLat/Lng`, `deliveryFee` (in the schema since the init migration) |
| Orders and payments without a table | `Order.tableId`, `Order.seatingId` and `Payment.tableId` are nullable |
| Restaurant location | `Restaurant.latitude/longitude`, set by the owner on a Leaflet map (`apps/web/src/app/(staff)/admin/settings/location-map.tsx`) |
| Customer accounts | `UserRole.CUSTOMER` is reserved (guests use a stateless JWT today) |
| Receipts | `apps/web/src/lib/pos/printer/receipt-format.ts` already labels `DELIVERY` "Delivery" |
| Listing rules | `apps/api/src/modules/marketplace/listing.ts` (one place to add "delivers to you") |

**Nothing can create a DELIVERY order today:**
- The POS accepts only TAKEAWAY/COUNTER (`POS_TYPES` in `apps/api/src/modules/pos/pos-orders.service.ts`). Offline sync goes through the same check.
- Guest QR orders and waiter orders never set `orderType`, so they stay `DINE_IN`.
- Counter-QR orders are hard-coded as TAKEAWAY.

**Guard tests** fail if anyone removes this reservation or lets DELIVERY in early:
- `apps/api/src/modules/orders/delivery-reservation.spec.ts`: the enum values and Order fields are still there.
- `apps/api/test/pos.e2e-spec.ts`: POS and offline sync refuse DELIVERY, and no order row is written.
- `apps/api/test/qr-session.e2e-spec.ts`: a guest can't request delivery, and QR orders are stored as dine-in with every delivery field empty.

## 3. Data model to add later

Every change is additive: existing rows stay valid, and none of the changes is destructive.

- **`UserRole.RIDER`**: a new enum value.
- **`DeliveryJob`**, one per delivery order:
  - Fields: `orderId` (unique), `restaurantId`, `riderId?`, `status`, `quotedFee`, `distanceM`, `etaAt`, `assignedAt`, `pickedUpAt`, `deliveredAt`, `failureReason`, `proofOfDelivery` (photo key or OTP check).
  - Status flow: `REQUESTED → ASSIGNED → PICKED_UP → DELIVERED`, with `FAILED` / `CANCELLED` as exits. It gets its own transition table, like `order-transitions.ts`.
- **Restaurant delivery settings**: `deliveryRadiusM`, `deliveryFeeBase`, `deliveryFeePerKm`, `deliveryMinOrder`, `deliveryPrepBufferMin`.
- **Plan gate**: `SubscriptionPlan.deliveryEnabled`, enforced by a guard following `apps/api/src/modules/inventory/inventory-feature.guard.ts`.
- **Rider location**:
  - Live pings are ephemeral: kept in memory now, Redis once there is more than one API instance.
  - Only a sampled breadcrumb (about one point every 30 s) is stored on the job, and it is deleted 30 days after delivery.

## 4. Order lifecycle

- Delivery orders use the existing `OrderStatus` path through `moveOrder` (`apps/api/src/modules/orders/order-transitions.ts`).
- The kitchen display shows them like takeaway tickets, with a "Delivery" badge.
- **READY** hands the order to dispatch. The job's `PICKED_UP` and `DELIVERED` steps drive the customer's tracking screen. The order itself ends at `SERVED`/`BILLED`, as today.
- Stock deduction and reversal rules (Module 10) don't change.

## 5. Checkout, fee and payment

1. The customer enters an address and confirms a map pin.
2. The server quotes distance and fee (straight-line haversine first, behind a `RouteEstimator` interface so a routing provider can replace it). It refuses with a clear error if the address is outside the radius or the order is under the minimum.
3. The quote is signed and short-lived. The accepted fee is stored on `Order.deliveryFee`, and totals add it next to tax and service charge.
4. Payment is **prepaid online only**, through the Module 8 `PaymentGateway` (`apps/api/src/modules/payments/gateway/payment-gateway.ts`) and the same `applyPaid` settlement.
   - Today's guest payments are tied to a table and seating (`lockTable`, `assertSeated` in `guest-payments.service.ts`).
   - Delivery needs a new **order-based** intent that locks the order row instead.
   - Cash on delivery is an open question (§10).

## 6. Realtime

- Use the existing `EventsService` (`apps/api/src/modules/realtime/events.service.ts`) and the `roleRoom` naming in `packages/types/src/events.ts`.
- New rooms:
  - `delivery:{orderId}`: the customer and the restaurant.
  - `rider:{userId}`: job offers and updates.
- Events go out only after commit, as everywhere else.
- **Rider pings:** at most one every 5 s per rider. They are accepted only while the rider has an `ASSIGNED`/`PICKED_UP` job, and only relayed to that job's room.

## 7. Apps and UI (when scheduled)

Mobile-first and map-first, the pattern customers know from Uber/DoorDash. Everything is built from `@snapdine/ui`, with light/dark themes and accessible states.

- **Customer tracking:**
  - Full-height map with the restaurant, the rider and the destination.
  - A bottom card with the ETA and a step timeline (Confirmed → Preparing → On the way → Delivered).
  - Call/message sheet. Calm states for "looking for a rider" and failures.
- **Rider PWA:**
  - A job offer card with distance and fee, and an accept timer.
  - Navigate (hands off to the device's maps app), Picked up, Delivered with photo or OTP.
  - Online/offline switch.
- **Admin dispatch board:** delivery orders by stage, manual assignment (D1), rider list with status, and delivery settings.

## 8. Security and privacy

- The customer's address and phone are visible only to the restaurant and the assigned rider, and only until the job ends.
- Location sharing stops on delivery. Riders can't see other riders' jobs.
- Every delivery action is audited through Module 12 (`AuditService.record` / `change` in `apps/api/src/modules/audit/audit.service.ts`), under a new `DELIVERY` audit category: assignment, reassignment, failed delivery, fee overrides and refunds.
- Tenant scoping comes from `@CurrentTenant`, as in every module.
- Rider endpoints get their own role guard.

## 9. Rollout

| Phase | Delivers |
|---|---|
| D1 | Own-fleet riders, delivery checkout and fee, manual assignment from the dispatch board, status-only tracking |
| D2 | Auto-assignment to the nearest available rider, offer timeout and re-offer |
| D3 | Live map tracking, proof of delivery, rider earnings view |

## 10. Open questions (decide when scheduling)

- Cash on delivery: allow it (rider cash reconciliation) or prepaid only?
- Rider pay model: per delivery, per km or hourly, and whether tips go to riders.
- Customer identity: named `CUSTOMER` accounts, or phone OTP per order?
- Refund policy for late or failed deliveries.
