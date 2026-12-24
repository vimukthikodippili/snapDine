import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { StorageConfig } from '../../config/config.type';
import { LocalStorageDriver } from './local-storage.driver';
import { S3StorageDriver } from './s3-storage.driver';
import { STORAGE_DRIVER } from './storage.driver';
import { StorageService } from './storage.service';
import { UploadsController } from './uploads.controller';

// Global: menu, restaurant settings and (later) marketplace all resolve
// media keys to URLs.
@Global()
@Module({
  imports: [JwtModule.register({})],
  controllers: [UploadsController],
  providers: [
    LocalStorageDriver,
    S3StorageDriver,
    {
      provide: STORAGE_DRIVER,
      inject: [ConfigService, LocalStorageDriver, S3StorageDriver],
      useFactory: (
        config: ConfigService,
        local: LocalStorageDriver,
        s3: S3StorageDriver,
      ) => (config.get<StorageConfig>('storage')!.driver === 's3' ? s3 : local),
    },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
