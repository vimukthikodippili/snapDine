import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import {
  ErrorCode,
  UPLOAD_CONTENT_TYPES,
  UploadPurpose,
  UploadTicket,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { StorageConfig } from '../../config/config.type';
import {
  extensionFor,
  KEY_PATTERN,
  STORAGE_DRIVER,
  StorageDriver,
} from './storage.driver';

const ABSOLUTE_URL = /^https?:\/\//i;

// Media storage for the whole app. Services store *keys*, never URLs; this
// service validates uploads, scopes keys to the uploading restaurant, and
// turns keys into public URLs for whichever driver is configured.
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  constructor(
    @Inject(STORAGE_DRIVER) private readonly driver: StorageDriver,
    private readonly config: ConfigService,
  ) {}

  get maxBytes(): number {
    return this.config.get<StorageConfig>('storage')!.maxBytes;
  }

  async createUploadTicket(
    restaurantId: string,
    input: { purpose: UploadPurpose; contentType: string; size: number },
  ): Promise<UploadTicket> {
    const extension = extensionFor(input.contentType);
    if (!extension) {
      throw new AppException(
        ErrorCode.UPLOAD_INVALID_TYPE,
        'Please upload a JPG, PNG or WebP image.',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        [
          {
            field: 'contentType',
            message: `Allowed: ${UPLOAD_CONTENT_TYPES.join(', ')}`,
          },
        ],
      );
    }
    if (input.size > this.maxBytes) {
      throw new AppException(
        ErrorCode.UPLOAD_TOO_LARGE,
        `Images must be ${Math.round(this.maxBytes / 1024 / 1024)} MB or smaller.`,
        HttpStatus.PAYLOAD_TOO_LARGE,
        [{ field: 'size', message: `Max ${this.maxBytes} bytes` }],
      );
    }

    const key = `restaurants/${restaurantId}/${input.purpose}/${randomUUID()}.${extension}`;
    const upload = await this.driver.createUpload({
      key,
      contentType: input.contentType,
      maxBytes: this.maxBytes,
    });
    return {
      url: upload.url,
      fields: upload.fields,
      key,
      publicUrl: this.driver.publicUrl(key),
      maxBytes: this.maxBytes,
      expiresAt: upload.expiresAt.toISOString(),
    };
  }

  // Called before persisting a client-supplied key on a record: it must be
  // a key we issued, for THIS restaurant and purpose, and actually uploaded.
  async assertUploaded(
    restaurantId: string,
    purpose: UploadPurpose,
    key: string,
  ): Promise<void> {
    const ok =
      KEY_PATTERN.test(key) &&
      key.startsWith(`restaurants/${restaurantId}/${purpose}/`) &&
      (await this.driver.exists(key));
    if (!ok) {
      throw AppException.unprocessable(
        ErrorCode.UPLOAD_NOT_FOUND,
        "We couldn't find that uploaded image. Please upload it again.",
        [
          {
            field:
              purpose === 'logo'
                ? 'logoKey'
                : purpose === 'cover'
                  ? 'coverKey'
                  : 'photoKey',
            message: 'Unknown upload',
          },
        ],
      );
    }
  }

  /** Public URL for a stored key; absolute legacy URLs pass through. */
  publicUrl(key: string | null | undefined): string | null {
    if (!key) return null;
    if (ABSOLUTE_URL.test(key)) return key;
    return this.driver.publicUrl(key);
  }

  // Replaced/removed images: best effort — a leftover file is harmless, a
  // failed save because cleanup failed is not.
  async deleteQuietly(key: string | null | undefined): Promise<void> {
    if (!key || ABSOLUTE_URL.test(key) || !KEY_PATTERN.test(key)) return;
    try {
      await this.driver.delete(key);
    } catch (error) {
      this.logger.warn({ key, err: error }, 'Failed to delete replaced media');
    }
  }
}
