import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap/configure-app';
import { AppConfig } from './config/config.type';

async function bootstrap() {
  // bufferLogs: boot-time logs are held until the pino logger is attached
  // in configureApp, so every line uses the same structured format.
  // rawBody: payment webhooks are verified against the exact bytes received.
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  configureApp(app);

  const appConfig = app.get(ConfigService).get<AppConfig>('app')!;
  await app.listen(appConfig.port);
}
void bootstrap();
