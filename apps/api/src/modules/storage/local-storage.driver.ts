import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { promises as fs } from 'fs';
import * as path from 'path';
import { AppConfig, AuthConfig, StorageConfig } from '../../config/config.type';
import {
  KEY_PATTERN,
  PresignedUpload,
  StorageDriver,
  UPLOAD_TICKET_TTL_SECONDS,
} from './storage.driver';

export interface LocalUploadClaims {
  typ: 'upload';
  key: string;
  contentType: string;
  maxBytes: number;
}

// Development driver: files live under UPLOAD_DIR and are served by the API
// at /media. Uploads go to POST /api/v1/uploads/local, authorised by a
// short-lived signed ticket — the same "browser uploads directly with a
// signed policy" shape as S3, so the frontend doesn't care which is active.
@Injectable()
export class LocalStorageDriver implements StorageDriver {
  private readonly logger = new Logger(LocalStorageDriver.name);

  constructor(
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
  ) {}

  private get storage(): StorageConfig {
    return this.config.get<StorageConfig>('storage')!;
  }

  private get secret(): string {
    return this.config.get<AuthConfig>('auth')!.jwtSecret;
  }

  async createUpload(input: {
    key: string;
    contentType: string;
    maxBytes: number;
  }): Promise<PresignedUpload> {
    const claims: LocalUploadClaims = { typ: 'upload', ...input };
    const token = this.jwt.sign(claims, {
      secret: this.secret,
      expiresIn: UPLOAD_TICKET_TTL_SECONDS,
    });
    const { apiBaseUrl } = this.config.get<AppConfig>('app')!;
    return {
      url: `${apiBaseUrl}/api/v1/uploads/local`,
      fields: { token },
      expiresAt: new Date(Date.now() + UPLOAD_TICKET_TTL_SECONDS * 1000),
    };
  }

  /** Returns the ticket's claims, or null if invalid/expired. */
  verifyTicket(token: string): LocalUploadClaims | null {
    try {
      const claims = this.jwt.verify<LocalUploadClaims>(token, {
        secret: this.secret,
      });
      return claims.typ === 'upload' && KEY_PATTERN.test(claims.key)
        ? claims
        : null;
    } catch {
      return null;
    }
  }

  async write(key: string, data: Buffer): Promise<void> {
    const file = this.resolve(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  }

  async exists(key: string): Promise<boolean> {
    try {
      await fs.access(this.resolve(key));
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await fs.unlink(this.resolve(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  publicUrl(key: string): string {
    return `${this.storage.local.publicBaseUrl}/${key}`;
  }

  // Keys are validated against KEY_PATTERN upstream; this is a second guard
  // against ever touching a path outside the upload directory.
  private resolve(key: string): string {
    const root = this.storage.local.dir;
    const file = path.resolve(root, key);
    if (!file.startsWith(root + path.sep)) {
      this.logger.error({ key }, 'Rejected storage key outside upload dir');
      throw new Error('Invalid storage key');
    }
    return file;
  }
}
