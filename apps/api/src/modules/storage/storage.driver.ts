// Port implemented by each storage backend. Keys are opaque, already
// validated paths like `restaurants/{id}/menu-item/{uuid}.webp`.
export interface PresignedUpload {
  /** Browser POSTs multipart `fields` + `file` here. */
  url: string;
  fields: Record<string, string>;
  expiresAt: Date;
}

export interface StorageDriver {
  createUpload(input: {
    key: string;
    contentType: string;
    maxBytes: number;
  }): Promise<PresignedUpload>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  publicUrl(key: string): string;
}

export const STORAGE_DRIVER = Symbol('STORAGE_DRIVER');

export const UPLOAD_TICKET_TTL_SECONDS = 5 * 60;

const EXTENSION_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function extensionFor(contentType: string): string | undefined {
  return EXTENSION_BY_TYPE[contentType];
}

// Identifies the real format from the file's first bytes. Used by the local
// driver so a renamed .exe can't be stored as "image/png"; S3 enforces the
// declared type via the signed policy instead.
export function sniffImageType(buffer: Buffer): string | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

// Every key this app issues matches this exact shape — anything else (path
// traversal, another bucket prefix) is rejected before touching storage.
export const KEY_PATTERN =
  /^restaurants\/[a-z0-9]{10,40}\/(menu-item|logo)\/[0-9a-f-]{36}\.(jpg|png|webp)$/;
