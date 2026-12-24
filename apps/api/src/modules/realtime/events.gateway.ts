import { Logger, UseFilters } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import {
  ApiErrorBody,
  boardRoom,
  ErrorCode,
  menuRoom,
  restaurantRoom,
  roleRoom,
  userRoom,
  SOCKET_EXCEPTION_EVENT,
  tableRoom,
} from '@snapdine/types';
import { WsExceptionsFilter } from '../../common/filters/ws-exceptions.filter';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingAccessService } from '../billing/access/billing-access.service';
import { SocketAuthPayload, WsAuthService } from './ws-auth.service';

/** Module 11: a pickup-token screen, opened with the restaurant's display link. */
interface DisplaySocketAuth {
  typ: 'display';
  restaurantId: string;
  exp?: undefined;
}
type SocketAuth = SocketAuthPayload | DisplaySocketAuth;
const DISPLAY_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

// Node's setTimeout overflows above ~24.8 days; tokens never live that long,
// but clamp anyway so a misconfigured expiry can't fire immediately.
const MAX_TIMER_MS = 2 ** 31 - 1;

function errorBody(code: ErrorCode, message: string): ApiErrorBody {
  return {
    statusCode: 401,
    code,
    message,
    timestamp: new Date().toISOString(),
  };
}

// One gateway, room-based isolation rather than literal dynamic Socket.IO
// namespaces — NestJS's @WebSocketGateway namespace is static, and per-tenant
// dynamic namespaces risk unbounded adapter/memory growth. Rooms:
//   staff -> restaurant:{id}               (every event for the restaurant)
//   guest -> restaurant:{id}:table:{id}    (only their own table's events)
// CORS is configured by RealtimeIoAdapter from CORS_ORIGINS.
@UseFilters(WsExceptionsFilter)
@WebSocketGateway()
export class EventsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(EventsGateway.name);
  private readonly expiryTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly wsAuthService: WsAuthService,
    private readonly billingAccess: BillingAccessService,
    private readonly prisma: PrismaService,
  ) {}

  // Authenticate in handshake middleware rather than in handleConnection, so
  // a rejected client gets a proper `connect_error` (with the ApiErrorBody in
  // `err.data`) instead of connecting and being dropped a moment later.
  afterInit(server: Server) {
    server.use((socket, next) => {
      // Display screens carry no user session: the link's token is the key,
      // and it unlocks only token numbers (see handleConnection).
      const display: unknown = socket.handshake.auth?.display;
      if (display !== undefined) {
        const refuse = () => {
          const message =
            'This screen link is no longer valid. Open the current link from Business & POS settings.';
          const error = new Error(message) as Error & { data: ApiErrorBody };
          error.data = errorBody(ErrorCode.AUTH_TOKEN_INVALID, message);
          next(error);
        };
        if (typeof display !== 'string' || !DISPLAY_TOKEN.test(display)) {
          return refuse();
        }
        this.prisma.restaurant
          .findUnique({
            where: { displayToken: display },
            select: { id: true, isActive: true },
          })
          .then((restaurant) => {
            if (!restaurant?.isActive) return refuse();
            const auth: DisplaySocketAuth = {
              typ: 'display',
              restaurantId: restaurant.id,
            };
            socket.data.auth = auth;
            next();
          })
          .catch(() => refuse());
        return;
      }
      const result = this.wsAuthService.authenticate(socket);
      if (result.error) {
        const { code, message } = result.error;
        const error = new Error(message) as Error & { data: ApiErrorBody };
        error.data = errorBody(code, message);
        return next(error);
      }
      // SUPER_ADMIN tokens carry no restaurantId and have no room to join;
      // a cross-restaurant platform feed is out of scope for Module 1.
      if (!result.payload.restaurantId) {
        const message = 'This account has no restaurant feed.';
        const error = new Error(message) as Error & { data: ApiErrorBody };
        error.data = {
          ...errorBody(ErrorCode.AUTH_TENANT_REQUIRED, message),
          statusCode: 403,
        };
        return next(error);
      }
      socket.data.auth = result.payload;
      // Module 9: diners of a suspended restaurant get no live feed (staff
      // still connect, to hear the billing.status_changed that unlocks them).
      if (result.payload.typ !== 'guest') return next();
      this.billingAccess
        .check(result.payload.restaurantId!)
        .then((access) => {
          if (access && !access.hasAccess) {
            const message = 'This restaurant isn’t taking orders right now.';
            const error = new Error(message) as Error & { data: ApiErrorBody };
            error.data = {
              ...errorBody(ErrorCode.RESTAURANT_UNAVAILABLE, message),
              statusCode: 403,
            };
            return next(error);
          }
          next();
        })
        .catch(() => next());
    });
  }

  /** Module 11: the display link was replaced — old screens must reconnect with the new one. */
  disconnectDisplays(restaurantId: string): void {
    if (!this.server?.sockets) return;
    for (const socket of this.server.sockets.sockets.values()) {
      const auth = socket.data.auth as SocketAuth | undefined;
      if (auth?.typ !== 'display' || auth.restaurantId !== restaurantId)
        continue;
      socket.emit(
        SOCKET_EXCEPTION_EVENT,
        errorBody(
          ErrorCode.AUTH_TOKEN_INVALID,
          'This screen link was replaced. Open the new link from Business & POS settings.',
        ),
      );
      socket.disconnect(true);
    }
  }

  /** Module 9: the restaurant was locked — tell its diners' phones and hang up. */
  disconnectGuests(restaurantId: string): void {
    if (!this.server?.sockets) return;
    for (const socket of this.server.sockets.sockets.values()) {
      const auth = socket.data.auth as SocketAuthPayload | undefined;
      if (auth?.typ !== 'guest' || auth.restaurantId !== restaurantId) continue;
      socket.emit(SOCKET_EXCEPTION_EVENT, {
        ...errorBody(
          ErrorCode.RESTAURANT_UNAVAILABLE,
          'This restaurant isn’t taking orders right now.',
        ),
        statusCode: 403,
      });
      socket.disconnect(true);
    }
  }

  handleConnection(client: Socket) {
    const auth = client.data.auth as SocketAuth;
    if (auth.typ === 'display') {
      void client.join(boardRoom(auth.restaurantId));
      return;
    }
    // Guests also join the public menu room so sold-out items vanish from
    // their menu live (menu.item_updated).
    const rooms =
      auth.typ === 'guest'
        ? [
            tableRoom(auth.restaurantId, auth.tableId),
            menuRoom(auth.restaurantId),
          ]
        : [
            restaurantRoom(auth.restaurantId!),
            // Module 10: role room (inventory alerts) + personal room (bell).
            roleRoom(auth.restaurantId!, auth.role),
            userRoom(auth.sub),
          ];
    void client.join(rooms);
    this.scheduleExpiryDisconnect(client, auth);
    this.logger.debug(
      `Socket ${client.id} (${auth.typ}) joined ${rooms.join(', ')}`,
    );
  }

  handleDisconnect(client: Socket) {
    const timer = this.expiryTimers.get(client.id);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(client.id);
    }
  }

  // Lightweight liveness check clients can use in tests/dev tools.
  @SubscribeMessage('ping')
  handlePing() {
    return { event: 'pong', data: Date.now() };
  }

  // A socket outliving its token would keep receiving events after the
  // session ended. Tell the client why, then close it; the client should
  // refresh (staff) or rescan (guest) and reconnect.
  private scheduleExpiryDisconnect(client: Socket, auth: SocketAuthPayload) {
    if (!auth.exp) return;
    const msUntilExpiry = Math.min(
      Math.max(auth.exp * 1000 - Date.now(), 0),
      MAX_TIMER_MS,
    );
    const timer = setTimeout(() => {
      client.emit(
        SOCKET_EXCEPTION_EVENT,
        errorBody(ErrorCode.AUTH_TOKEN_EXPIRED, 'Your session has expired.'),
      );
      client.disconnect(true);
    }, msUntilExpiry);
    timer.unref();
    this.expiryTimers.set(client.id, timer);
  }
}
