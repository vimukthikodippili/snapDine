import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { IsIn, IsInt, IsString, Max, Min } from 'class-validator';
import {
  ErrorCode,
  UploadPurpose,
  UploadTicket,
  UserRole,
} from '@snapdine/types';
import { CurrentTenant } from '../../common/decorators/current-user.decorator';
import { AppException } from '../../common/errors';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { LocalStorageDriver } from './local-storage.driver';
import {
  sniffImageType,
  STORAGE_DRIVER,
  StorageDriver,
} from './storage.driver';
import { StorageService } from './storage.service';

const PURPOSES: UploadPurpose[] = ['menu-item', 'logo', 'cover'];

class CreateUploadDto {
  @IsIn(PURPOSES)
  purpose!: UploadPurpose;

  // Validated against the allow-list in StorageService so the error carries
  // the dedicated UPLOAD_INVALID_TYPE code; this only types it.
  @IsString()
  contentType!: string;

  @IsInt()
  @Min(1)
  @Max(100 * 1024 * 1024)
  size!: number;
}

// Hard ceiling for the local multipart parser; StorageService.maxBytes
// (MEDIA_MAX_BYTES) is the real, configurable limit checked per ticket.
const LOCAL_PARSER_LIMIT = 20 * 1024 * 1024;

@ApiTags('uploads')
@Controller()
export class UploadsController {
  constructor(
    private readonly storage: StorageService,
    @Inject(STORAGE_DRIVER) private readonly driver: StorageDriver,
  ) {}

  // Step 1: ask for an upload ticket. The browser then uploads the file
  // straight to storage (S3, or the local endpoint below) — files never
  // stream through the API in production.
  @ApiBearerAuth()
  @Roles(UserRole.RESTAURANT_ADMIN)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('admin/uploads')
  createTicket(
    @CurrentTenant() restaurantId: string,
    @Body() dto: CreateUploadDto,
  ): Promise<UploadTicket> {
    return this.storage.createUploadTicket(restaurantId, dto);
  }

  // Local driver only: the "bucket" endpoint. Authorised by the signed
  // ticket (not a session), mirroring how S3 trusts its presigned policy.
  @Public()
  @SkipThrottle()
  @Post('uploads/local')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: LOCAL_PARSER_LIMIT, files: 1 },
    }),
  )
  async localUpload(
    @Body('token') token: string | undefined,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<void> {
    if (!(this.driver instanceof LocalStorageDriver)) {
      throw AppException.notFound(ErrorCode.NOT_FOUND, 'Not found.');
    }
    const claims = token ? this.driver.verifyTicket(token) : null;
    if (!claims) {
      throw AppException.unauthorized(
        ErrorCode.UPLOAD_TOKEN_INVALID,
        'This upload link has expired. Please try again.',
      );
    }
    if (!file?.buffer?.length) {
      throw AppException.badRequest(
        ErrorCode.BAD_REQUEST,
        'No file was uploaded.',
        [{ field: 'file', message: 'Required' }],
      );
    }
    if (file.size > claims.maxBytes) {
      throw new AppException(
        ErrorCode.UPLOAD_TOO_LARGE,
        'This image is too large.',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }
    // Trust the bytes, not the browser's declared type.
    if (sniffImageType(file.buffer) !== claims.contentType) {
      throw new AppException(
        ErrorCode.UPLOAD_INVALID_TYPE,
        "This file isn't the image type it claims to be.",
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }
    await this.driver.write(claims.key, file.buffer);
  }
}
