import { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';
import { AppConfig } from '../../config/config.type';

// @WebSocketGateway options are static decorator arguments, so env-driven
// settings (the CORS allowlist) are applied here instead — the same
// CORS_ORIGINS list the HTTP side uses.
export class RealtimeIoAdapter extends IoAdapter {
  constructor(private readonly appContext: INestApplicationContext) {
    super(appContext);
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    const { corsOrigins } = this.appContext
      .get(ConfigService)
      .get<AppConfig>('app')!;
    return super.createIOServer(port, {
      ...options,
      cors: { origin: corsOrigins, credentials: true },
    });
  }
}
