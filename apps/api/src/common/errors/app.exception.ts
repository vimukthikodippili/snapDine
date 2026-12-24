import { HttpException, HttpStatus } from '@nestjs/common';
import { ApiErrorDetail, ErrorCode } from '@snapdine/types';

// The one exception type services should throw for expected failures. It
// carries a stable machine-readable `code` alongside the HTTP status, which
// AllExceptionsFilter turns into the standard error envelope. Use the static
// helpers for the common statuses so call sites stay short:
//   throw AppException.notFound(ErrorCode.TABLE_NOT_FOUND, 'Table not found');
export class AppException extends HttpException {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    status: HttpStatus,
    public readonly details?: ApiErrorDetail[],
  ) {
    super({ code, message, details }, status);
  }

  static badRequest(
    code: ErrorCode,
    message: string,
    details?: ApiErrorDetail[],
  ) {
    return new AppException(code, message, HttpStatus.BAD_REQUEST, details);
  }

  static unauthorized(code: ErrorCode, message: string) {
    return new AppException(code, message, HttpStatus.UNAUTHORIZED);
  }

  static forbidden(code: ErrorCode, message: string) {
    return new AppException(code, message, HttpStatus.FORBIDDEN);
  }

  static notFound(code: ErrorCode, message: string) {
    return new AppException(code, message, HttpStatus.NOT_FOUND);
  }

  static conflict(
    code: ErrorCode,
    message: string,
    details?: ApiErrorDetail[],
  ) {
    return new AppException(code, message, HttpStatus.CONFLICT, details);
  }

  static unprocessable(
    code: ErrorCode,
    message: string,
    details?: ApiErrorDetail[],
  ) {
    return new AppException(
      code,
      message,
      HttpStatus.UNPROCESSABLE_ENTITY,
      details,
    );
  }
}
