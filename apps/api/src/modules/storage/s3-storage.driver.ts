import {
  DeleteObjectCommand,
  HeadObjectCommand,
  NotFound,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageConfig } from '../../config/config.type';
import {
  PresignedUpload,
  StorageDriver,
  UPLOAD_TICKET_TTL_SECONDS,
} from './storage.driver';

// Production driver for any S3-compatible store (AWS S3, Cloudflare R2,
// MinIO). Uses a presigned POST *policy* rather than a presigned PUT: the
// bucket itself then enforces the size range and exact Content-Type, which
// a PUT URL can't — so limits hold even against a hand-crafted request.
@Injectable()
export class S3StorageDriver implements StorageDriver {
  private client?: S3Client;

  constructor(private readonly config: ConfigService) {}

  private get s3() {
    return this.config.get<StorageConfig>('storage')!.s3;
  }

  private getClient(): S3Client {
    this.client ??= new S3Client({
      region: this.s3.region,
      endpoint: this.s3.endpoint,
      forcePathStyle: this.s3.forcePathStyle,
      credentials: {
        accessKeyId: this.s3.accessKeyId,
        secretAccessKey: this.s3.secretAccessKey,
      },
    });
    return this.client;
  }

  async createUpload(input: {
    key: string;
    contentType: string;
    maxBytes: number;
  }): Promise<PresignedUpload> {
    const { url, fields } = await createPresignedPost(this.getClient(), {
      Bucket: this.s3.bucket,
      Key: input.key,
      Conditions: [
        ['content-length-range', 1, input.maxBytes],
        ['eq', '$Content-Type', input.contentType],
      ],
      Fields: { 'Content-Type': input.contentType },
      Expires: UPLOAD_TICKET_TTL_SECONDS,
    });
    return {
      url,
      fields,
      expiresAt: new Date(Date.now() + UPLOAD_TICKET_TTL_SECONDS * 1000),
    };
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.getClient().send(
        new HeadObjectCommand({ Bucket: this.s3.bucket, Key: key }),
      );
      return true;
    } catch (error) {
      if (
        error instanceof NotFound ||
        (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode === 404
      ) {
        return false;
      }
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await this.getClient().send(
      new DeleteObjectCommand({ Bucket: this.s3.bucket, Key: key }),
    );
  }

  publicUrl(key: string): string {
    return `${this.s3.publicBaseUrl}/${key}`;
  }
}
