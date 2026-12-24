import { registerAs } from '@nestjs/config';
import { AppConfig } from './config.type';

export default registerAs('app', (): AppConfig => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port: parseInt(process.env.API_PORT ?? '5001', 10),
    // Public origin of apps/web. QR codes encode `${webBaseUrl}/order/{token}`
    // — the customer lands on the web app, which then calls this API.
    webBaseUrl: (process.env.WEB_BASE_URL ?? 'http://localhost:5000').replace(
      /\/+$/,
      '',
    ),
    apiBaseUrl: (process.env.API_BASE_URL ?? 'http://localhost:5001').replace(
      /\/+$/,
      '',
    ),
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
});
