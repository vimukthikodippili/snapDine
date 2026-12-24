import { registerAs } from '@nestjs/config';
import * as path from 'path';
import { StorageConfig } from './config.type';

export default registerAs('storage', (): StorageConfig => {
  const apiBase = (process.env.API_BASE_URL ?? 'http://localhost:5001').replace(
    /\/+$/,
    '',
  );
  return {
    driver: (process.env.STORAGE_DRIVER as 'local' | 's3') ?? 'local',
    maxBytes: Number(process.env.MEDIA_MAX_BYTES ?? 5 * 1024 * 1024),
    local: {
      dir: path.resolve(process.env.UPLOAD_DIR ?? './uploads'),
      publicBaseUrl: `${apiBase}/media`,
    },
    s3: {
      bucket: process.env.S3_BUCKET ?? '',
      region: process.env.S3_REGION ?? 'auto',
      endpoint: process.env.S3_ENDPOINT || undefined,
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
      publicBaseUrl: (process.env.S3_PUBLIC_URL ?? '').replace(/\/+$/, ''),
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    },
  };
});
