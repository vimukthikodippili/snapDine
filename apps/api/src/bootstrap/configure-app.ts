import {
  INestApplication,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as express from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { validationExceptionFactory } from '../common/errors';
import { AppConfig, StorageConfig } from '../config/config.type';
import { RealtimeIoAdapter } from '../modules/realtime/realtime-io.adapter';

export const API_PREFIX = 'api/v1';

// Everything that shapes the HTTP pipeline lives here, and both main.ts and
// the e2e suite call it — so tests exercise exactly what production runs
// (same prefix, validation, CORS, error envelope) instead of a lookalike.
export function configureApp(app: INestApplication): void {
  const appConfig = app.get(ConfigService).get<AppConfig>('app')!;

  app.useLogger(app.get(Logger));
  app.flushLogs();

  app.use(helmet());

  // Local storage driver only: serve uploaded media. Files are immutable
  // (every upload gets a new key), so they can be cached for a year.
  const storage = app.get(ConfigService).get<StorageConfig>('storage')!;
  if (storage.driver === 'local') {
    app.use(
      '/media',
      express.static(storage.local.dir, {
        immutable: true,
        maxAge: '365d',
        index: false,
        dotfiles: 'deny',
        setHeaders: (res) => {
          // Helmet's same-origin CORP would stop the web app (another
          // origin) from displaying these images.
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('X-Content-Type-Options', 'nosniff');
        },
      }),
    );
  }
  app.enableCors({
    origin: appConfig.corsOrigins,
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });

  app.useWebSocketAdapter(new RealtimeIoAdapter(app));

  app.setGlobalPrefix(API_PREFIX, {
    exclude: [{ path: 'health', method: RequestMethod.GET }],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
    }),
  );

  // Lets Prisma disconnect and in-flight requests finish on SIGTERM
  // (container stop / rolling deploy) instead of being cut off.
  app.enableShutdownHooks();

  if (!appConfig.isProduction) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('SnapDine API')
        .setDescription(
          'Errors always use the ApiErrorBody envelope: { statusCode, code, message, details?, path, timestamp, requestId }.',
        )
        .setVersion('1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }
}
