import { ErrorCode } from '@snapdine/types';
import { AppException } from '../../../common/errors';

// Maps passport-jwt's failure `info` to a typed 401. Guests get wording that
// points them back to the QR code, since they have no login to fall back to.
export function toAuthException(
  info: unknown,
  audience: 'staff' | 'guest' = 'staff',
): AppException {
  // Matched by name, not instanceof: passport-jwt may resolve its own copy
  // of jsonwebtoken, whose error classes aren't the ones @nestjs/jwt exports.
  const errorName = info instanceof Error ? info.name : undefined;
  if (errorName === 'TokenExpiredError') {
    return AppException.unauthorized(
      ErrorCode.AUTH_TOKEN_EXPIRED,
      audience === 'guest'
        ? 'Your table session has expired. Please scan the QR code again.'
        : 'Your session has expired. Please sign in again.',
    );
  }
  if (info instanceof Error && info.message === 'No auth token') {
    return AppException.unauthorized(
      ErrorCode.AUTH_UNAUTHENTICATED,
      audience === 'guest'
        ? 'Please scan the QR code at your table to continue.'
        : 'You need to sign in to do that.',
    );
  }
  return AppException.unauthorized(
    ErrorCode.AUTH_TOKEN_INVALID,
    audience === 'guest'
      ? 'Your table session is invalid. Please scan the QR code again.'
      : 'Your session is invalid. Please sign in again.',
  );
}
