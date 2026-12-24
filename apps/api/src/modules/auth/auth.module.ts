import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { TablesModule } from '../tables/tables.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GuestJwtStrategy } from './strategies/guest-jwt.strategy';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  imports: [
    PassportModule,
    // No default secret registered here — every sign/verify call passes its
    // own secret explicitly (staff/refresh/guest/QR tokens each use a
    // different one), so a bare JwtModule.register({}) is sufficient.
    JwtModule.register({}),
    UsersModule,
    RestaurantsModule,
    TablesModule, // QrService (resolve scans) + TableStatusService (seat on scan)
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, GuestJwtStrategy],
  exports: [AuthService],
})
export class AuthModule {}
