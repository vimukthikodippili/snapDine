import { HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ErrorCode } from '@snapdine/types';
import { AppException } from '../errors';

// Rate-limit buckets are keyed by client IP, plus the submitted email when
// there is one (login/register). That gives per-account brute-force
// protection without one noisy client on a shared NAT throttling everyone.
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const ip: string = req.ips?.length ? req.ips[0] : req.ip;
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : typeof req.body?.owner?.email === 'string'
          ? req.body.owner.email.trim().toLowerCase()
          : '';
    return email ? `${ip}|${email}` : ip;
  }

  protected async throwThrottlingException(): Promise<void> {
    throw new AppException(
      ErrorCode.RATE_LIMITED,
      'Too many attempts. Please wait a minute and try again.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
