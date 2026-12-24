import { Injectable } from '@nestjs/common';
import {
  AuditAlertPayload,
  AuditCreatedEvent,
  BillingStatusChangedEvent,
  boardRoom,
  boardStateFor,
  BoardTokenEvent,
  OrderStatus,
  BillUpdatedEvent,
  InventoryItemChangedEvent,
  InventoryLowStockEvent,
  InventoryRestockedEvent,
  NotificationCreatedEvent,
  roleRoom,
  UserRole,
  userRoom,
  MenuItemUpdatedEvent,
  TableCallEvent,
  OrderCookTimeSetEvent,
  menuRoom,
  OrderCreatedEvent,
  OrderStatusChangedEvent,
  PosOrderPaidEvent,
  PosPendingOrderEvent,
  PosPendingResolvedEvent,
  restaurantRoom,
  ShiftChangedEvent,
  TablePaidEvent,
  WaiterAssignedEvent,
  SOCKET_EVENTS,
  SocketEventName,
  TableStatusChangedEvent,
  TableRemovedEvent,
  TableUpdatedEvent,
  tableRoom,
} from '@snapdine/types';
import { PrismaService } from '../../prisma/prisma.service';
import { EventsGateway } from './events.gateway';

// Business logic (TablesService, OrdersService, ...) calls this instead of
// importing EventsGateway directly, so the gateway implementation stays
// swappable/testable without touching every emitter.
//
// Every event goes to the restaurant's staff room; events tied to a table
// also go to that table's guest room. Socket.IO de-duplicates sockets across
// the combined room list, so nobody receives an event twice.
@Injectable()
export class EventsService {
  constructor(
    private readonly gateway: EventsGateway,
    private readonly prisma: PrismaService,
  ) {}

  // Staff get the full audit context; the table's guests get only the
  // status itself — override reasons ("walked out without paying") and staff
  // names are internal.
  emitTableStatusChanged(payload: TableStatusChangedEvent): void {
    const server = this.gateway.server;
    server
      .to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.TABLE_STATUS_CHANGED, payload);
    const guestPayload: TableStatusChangedEvent = {
      restaurantId: payload.restaurantId,
      tableId: payload.tableId,
      status: payload.status,
      previousStatus: payload.previousStatus,
      changedAt: payload.changedAt,
      isOverride: false,
      actor: { type: 'SYSTEM' },
    };
    server
      .to(tableRoom(payload.restaurantId, payload.tableId))
      .except(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.TABLE_STATUS_CHANGED, guestPayload);
  }

  // Public-safe payload: staff and every guest viewing the menu.
  // --- Module 10: inventory ---------------------------------------------------------

  /** Owners/managers and the kitchen; waiters only see the effect on the menu. */
  private stockRooms(restaurantId: string): string[] {
    return [
      roleRoom(restaurantId, UserRole.RESTAURANT_ADMIN),
      roleRoom(restaurantId, UserRole.KITCHEN),
    ];
  }

  emitInventoryLowStock(payload: InventoryLowStockEvent): void {
    this.gateway.server
      .to(this.stockRooms(payload.restaurantId))
      .emit(SOCKET_EVENTS.INVENTORY_LOW_STOCK, payload);
  }

  emitInventoryRestocked(payload: InventoryRestockedEvent): void {
    this.gateway.server
      .to(this.stockRooms(payload.restaurantId))
      .emit(SOCKET_EVENTS.INVENTORY_RESTOCKED, payload);
  }

  emitInventoryItemChanged(payload: InventoryItemChangedEvent): void {
    this.gateway.server
      .to(this.stockRooms(payload.restaurantId))
      .emit(SOCKET_EVENTS.INVENTORY_ITEM_CHANGED, payload);
  }

  /**
   * Module 12: new activity-log entries (ids only) for owners and managers;
   * the live view refetches through the API, which applies their scope.
   */
  emitAuditCreated(payload: AuditCreatedEvent): void {
    this.gateway.server
      .to(roleRoom(payload.restaurantId, UserRole.RESTAURANT_ADMIN))
      .emit(SOCKET_EVENTS.AUDIT_CREATED, payload);
  }

  /** Module 12: a security alert, to owners and managers. */
  emitAuditAlert(restaurantId: string, payload: AuditAlertPayload): void {
    this.gateway.server
      .to(roleRoom(restaurantId, UserRole.RESTAURANT_ADMIN))
      .emit(SOCKET_EVENTS.AUDIT_ALERT, payload);
  }

  emitNotificationCreated(payload: NotificationCreatedEvent): void {
    this.gateway.server
      .to(userRoom(payload.userId))
      .emit(SOCKET_EVENTS.NOTIFICATION_CREATED, payload);
  }

  /** Module 11: register feed — staff of the restaurant (cashiers, admins). */
  emitPosOrderPaid(payload: PosOrderPaidEvent): void {
    this.gateway.server
      ?.to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.POS_ORDER_PAID, payload);
  }

  emitMenuItemUpdated(payload: MenuItemUpdatedEvent): void {
    this.gateway.server
      .to([
        restaurantRoom(payload.restaurantId),
        menuRoom(payload.restaurantId),
      ])
      .emit(SOCKET_EVENTS.MENU_ITEM_UPDATED, payload);
  }

  // Staff-only: carries assignment and other back-of-house details.
  emitTableUpdated(payload: TableUpdatedEvent): void {
    this.gateway.server
      .to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.TABLE_UPDATED, payload);
  }

  emitTableRemoved(payload: TableRemovedEvent): void {
    this.gateway.server
      .to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.TABLE_REMOVED, payload);
  }

  // Module 5 — staff-only: who owns which table, payments, shifts.
  emitWaiterAssigned(payload: WaiterAssignedEvent): void {
    this.gateway.server
      .to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.WAITER_ASSIGNED, payload);
  }

  // Paid in full: staff and every phone at the table.
  emitTablePaid(payload: TablePaidEvent): void {
    this.gateway.server
      .to([
        restaurantRoom(payload.restaurantId),
        tableRoom(payload.restaurantId, payload.tableId),
      ])
      .emit(SOCKET_EVENTS.TABLE_PAID, payload);
  }

  // Module 6: money came in against a table's bill (guest shares, waiter).
  emitBillUpdated(payload: BillUpdatedEvent): void {
    this.gateway.server
      .to([
        restaurantRoom(payload.restaurantId),
        tableRoom(payload.restaurantId, payload.tableId),
      ])
      .emit(SOCKET_EVENTS.BILL_UPDATED, payload);
  }

  // Module 6: "Call waiter" — staff get the alert, the table sees progress.
  emitTableCall(
    event:
      | typeof SOCKET_EVENTS.TABLE_CALL_CREATED
      | typeof SOCKET_EVENTS.TABLE_CALL_UPDATED,
    payload: TableCallEvent,
  ): void {
    this.gateway.server
      .to([
        restaurantRoom(payload.restaurantId),
        tableRoom(payload.restaurantId, payload.tableId),
      ])
      .emit(event, payload);
  }

  emitShiftChanged(payload: ShiftChangedEvent): void {
    this.gateway.server
      .to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.SHIFT_CHANGED, payload);
  }

  emitOrderCreated(payload: OrderCreatedEvent): void {
    this.emit(
      SOCKET_EVENTS.ORDER_CREATED,
      payload.restaurantId,
      payload.tableId,
      payload,
    );
  }

  // Staff see why an order was rejected in full; the table's guests get
  // the reason code (to show a friendly message) but never the kitchen's
  // internal note.
  emitOrderStatusChanged(payload: OrderStatusChangedEvent): void {
    const server = this.gateway.server;
    server
      .to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.ORDER_STATUS_CHANGED, payload);
    if (!payload.tableId) {
      // Counter / takeaway: the customer screen shows the token's new state.
      void this.boardForOrder(
        payload.restaurantId,
        payload.orderId,
        payload.status,
      );
      return;
    }
    const { rejectionNote: _internal, ...guestPayload } = payload;
    void _internal;
    server
      .to(tableRoom(payload.restaurantId, payload.tableId))
      .except(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.ORDER_STATUS_CHANGED, guestPayload);
  }

  /** Module 11: a customer ordered from the counter QR — the registers' Pending tab. */
  emitPosPendingOrder(payload: PosPendingOrderEvent): void {
    this.gateway.server
      .to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.POS_PENDING_ORDER, payload);
  }

  /** Module 11: a pending counter order was paid, expired or cancelled. */
  emitPosPendingResolved(payload: PosPendingResolvedEvent): void {
    this.gateway.server
      .to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.POS_PENDING_RESOLVED, payload);
  }

  /** Module 11: a token appears / moves / leaves on the pickup screen. */
  emitBoardToken(restaurantId: string, event: BoardTokenEvent): void {
    this.gateway.server
      .to(boardRoom(restaurantId))
      .emit(SOCKET_EVENTS.BOARD_TOKEN, event);
  }

  /** Module 11: the display link was rotated. */
  disconnectBoards(restaurantId: string): void {
    this.gateway.disconnectDisplays(restaurantId);
  }

  // Status events don't carry the token (most producers are table flows);
  // only table-less orders are looked up, after commit, best effort.
  private async boardForOrder(
    restaurantId: string,
    orderId: string,
    status: OrderStatus,
  ): Promise<void> {
    try {
      const order = await this.prisma.order.findFirst({
        where: { id: orderId, restaurantId },
        select: { pickupToken: true },
      });
      if (order?.pickupToken == null) return;
      this.emitBoardToken(restaurantId, {
        token: order.pickupToken,
        state: boardStateFor(status),
      });
    } catch {
      // A missed board update heals on the screen's next snapshot refresh.
    }
  }

  // Starts/re-times the guest countdown; also keeps KDS timers in step.
  emitOrderCookTimeSet(payload: OrderCookTimeSetEvent): void {
    this.emit(
      SOCKET_EVENTS.ORDER_COOK_TIME_SET,
      payload.restaurantId,
      payload.tableId,
      payload,
    );
  }

  /** Module 9: staff only (diners never hear about billing). */
  emitBillingStatusChanged(payload: BillingStatusChangedEvent): void {
    this.gateway.server
      ?.to(restaurantRoom(payload.restaurantId))
      .emit(SOCKET_EVENTS.BILLING_STATUS_CHANGED, payload);
    if (!payload.hasAccess) this.gateway.disconnectGuests(payload.restaurantId);
  }

  private emit(
    event: SocketEventName,
    restaurantId: string,
    tableId: string | null,
    payload: object,
  ): void {
    const rooms = [restaurantRoom(restaurantId)];
    if (tableId) rooms.push(tableRoom(restaurantId, tableId));
    this.gateway.server.to(rooms).emit(event, payload);
  }
}
