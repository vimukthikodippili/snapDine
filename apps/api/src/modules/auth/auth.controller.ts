import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtPayload } from '@snapdine/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AllowWhenSuspended } from '../billing/access/allow-when-suspended.decorator';
import { AuthService } from './auth.service';
import { Public } from './decorators/public.decorator';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { StaffLoginDto } from './dto/staff-login.dto';

const MINUTE_MS = 60_000;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60 * MINUTE_MS } })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  // Throttled per IP *and* email (see AppThrottlerGuard), so one attacker
  // can't lock a user out for everyone and a shared office IP isn't one
  // bucket for all staff.
  @Public()
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: StaffLoginDto) {
    return this.authService.login(dto.email, dto.password);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: MINUTE_MS } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @ApiBearerAuth()
  @AllowWhenSuspended()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@CurrentUser() user: JwtPayload) {
    return this.authService.logout(user);
  }

  @ApiBearerAuth()
  @AllowWhenSuspended()
  @Get('me')
  me(@CurrentUser() user: JwtPayload) {
    return this.authService.getProfile(user.sub);
  }

  // Customer entry point: scanning a table's QR opens /order/{qrToken} on
  // the web app, which calls this to exchange the QR token for a guest
  // session before showing the menu.
  @Public()
  @Throttle({ default: { limit: 20, ttl: MINUTE_MS } })
  @Post('tables/:qrToken/session')
  @HttpCode(HttpStatus.CREATED)
  issueGuestSession(@Param('qrToken') qrToken: string) {
    return this.authService.issueGuestSession(qrToken);
  }
}
