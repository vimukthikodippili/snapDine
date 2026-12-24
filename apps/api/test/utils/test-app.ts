import { INestApplication } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import * as request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../../src/app.module';
import { API_PREFIX, configureApp } from '../../src/bootstrap/configure-app';
import { PrismaService } from '../../src/prisma/prisma.service';

export interface TestApp {
  app: INestApplication;
  prisma: PrismaService;
  baseUrl: string; // http://127.0.0.1:{port}
  api: (path: string) => string; // `/api/v1${path}` for supertest
}

// Boots the real AppModule through the same configureApp() that main.ts
// uses, on a random port (sockets need a real listener).
export async function createTestApp(
  // Swap providers for a suite (e.g. a payment gateway with a fake HTTP API).
  override?: (builder: TestingModuleBuilder) => TestingModuleBuilder,
): Promise<TestApp> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  const moduleRef = await (override ? override(builder) : builder).compile();

  const app = moduleRef.createNestApplication({
    bufferLogs: true,
    rawBody: true,
  });
  configureApp(app);
  await app.listen(0);

  const { port } = app.getHttpServer().address();
  return {
    app,
    prisma: app.get(PrismaService),
    baseUrl: `http://127.0.0.1:${port}`,
    api: (path: string) => `/${API_PREFIX}${path}`,
  };
}

// Deletes every fixture restaurant whose slug starts with `prefix`. Orders
// go first: OrderItem -> MenuItem is onDelete: Restrict (historical orders
// must never silently lose line items), which would otherwise block the
// restaurant's cascade delete.
export async function cleanupRestaurants(
  prisma: PrismaService,
  prefix: string,
): Promise<void> {
  const where = { restaurant: { slug: { startsWith: prefix } } };
  await prisma.order.deleteMany({ where });
  await prisma.restaurant.deleteMany({
    where: { slug: { startsWith: prefix } },
  });
}

// Creates a staff account the way production does: an admin invites, the
// invitee accepts the emailed link. (Outside production the API returns
// the invite link, standing in for the email.)
export async function addStaff(
  t: TestApp,
  adminToken: string,
  input: {
    email: string;
    role: 'WAITER' | 'KITCHEN' | 'CASHIER' | 'RESTAURANT_ADMIN';
    password?: string;
    firstName?: string;
  },
): Promise<{ id: string; token: string; refreshToken: string }> {
  const path =
    input.role === 'RESTAURANT_ADMIN'
      ? '/admin/staff/admins/invites'
      : '/admin/staff/invites';
  const invited = await request(t.baseUrl)
    .post(t.api(path))
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      email: input.email,
      firstName: input.firstName,
      ...(input.role === 'RESTAURANT_ADMIN' ? {} : { role: input.role }),
    })
    .expect(201);
  const token = (invited.body.inviteUrl as string).split('/invite/')[1];
  const accepted = await request(t.baseUrl)
    .post(t.api(`/auth/invites/${token}/accept`))
    .send({
      firstName: input.firstName ?? input.role.toLowerCase(),
      lastName: 'Test',
      password: input.password ?? 'Passw0rd!',
    })
    .expect(201);
  return {
    id: accepted.body.user.id,
    token: accepted.body.accessToken,
    refreshToken: accepted.body.refreshToken,
  };
}

export async function connectSocket(
  baseUrl: string,
  token: string,
): Promise<Socket> {
  const socket = io(baseUrl, {
    transports: ['websocket'],
    auth: { token },
    reconnection: false,
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return socket;
}

// socket.disconnect() doesn't wait for the transport to finish tearing down;
// without awaiting, the close handshake can still be in flight when the
// HTTP server shuts down, which trips Jest's open-handle detection.
export async function closeSocket(socket: Socket): Promise<void> {
  if (socket.disconnected) return;
  await new Promise<void>((resolve) => {
    socket.once('disconnect', () => resolve());
    socket.disconnect();
  });
}

export function waitForEvent<T = unknown>(
  socket: Socket,
  event: string,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for ${event}`)),
      timeoutMs,
    );
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

// Resolves true if `event` arrives within the window, false otherwise — for
// asserting that an event is NOT delivered (tenant/table isolation).
export function receivesWithin(
  socket: Socket,
  event: string,
  windowMs = 500,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const handler = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve(false);
    }, windowMs);
    socket.once(event, handler);
  });
}
