export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  webBaseUrl: string;
  /** Public origin of this API (used to build local upload/media URLs). */
  apiBaseUrl: string;
  corsOrigins: string[];
}

export interface StorageConfig {
  driver: 'local' | 's3';
  maxBytes: number;
  local: { dir: string; publicBaseUrl: string };
  s3: {
    bucket: string;
    region: string;
    endpoint?: string;
    accessKeyId: string;
    secretAccessKey: string;
    publicBaseUrl: string;
    forcePathStyle: boolean;
  };
}

export interface MailConfig {
  driver: 'log' | 'smtp';
  smtpUrl?: string;
  from: string;
}

export interface AuthConfig {
  jwtSecret: string;
  jwtAccessExpiresIn: string;
  jwtRefreshSecret: string;
  jwtRefreshExpiresIn: string;
  guestJwtSecret: string;
  guestJwtExpiresIn: string;
  qrJwtSecret: string;
  /** Unset = printed QR codes never expire (revoked by regenerating). */
  qrJwtExpiresIn?: string;
}
