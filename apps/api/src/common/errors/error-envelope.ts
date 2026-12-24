import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorDetail, ErrorCode } from '@snapdine/types';
import { AppException } from './app.exception';

// Transport-agnostic result of classifying any thrown value. The HTTP filter
// and the WebSocket filter both build their wire payloads from this, so a
// given failure looks identical over REST and Socket.IO.
export interface NormalizedError {
  status: number;
  code: ErrorCode;
  message: string;
  details?: ApiErrorDetail[];
  // True for anything the client didn't cause (5xx) — logged at error level
  // with a stack, and its real message is never sent to the client.
  isServerError: boolean;
}

const GENERIC_SERVER_MESSAGE =
  'Something went wrong on our side. Please try again.';

const DEFAULT_CODE_BY_STATUS: Record<number, ErrorCode> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.BAD_REQUEST,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.AUTH_UNAUTHENTICATED,
  [HttpStatus.FORBIDDEN]: ErrorCode.AUTH_FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCode.NOT_FOUND,
  [HttpStatus.CONFLICT]: ErrorCode.RESOURCE_CONFLICT,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RATE_LIMITED,
  [HttpStatus.PAYLOAD_TOO_LARGE]: ErrorCode.UPLOAD_TOO_LARGE,
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: ErrorCode.UPLOAD_INVALID_TYPE,
  [HttpStatus.SERVICE_UNAVAILABLE]: ErrorCode.SERVICE_UNAVAILABLE,
};

const DEFAULT_MESSAGE_BY_STATUS: Record<number, string> = {
  [HttpStatus.UNAUTHORIZED]: 'You need to sign in to do that.',
  [HttpStatus.FORBIDDEN]: "You don't have permission to do that.",
  [HttpStatus.NOT_FOUND]: 'The requested resource was not found.',
  [HttpStatus.TOO_MANY_REQUESTS]:
    'Too many requests. Please wait a moment and try again.',
};

function defaultCodeFor(status: number): ErrorCode {
  return (
    DEFAULT_CODE_BY_STATUS[status] ??
    (status >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST)
  );
}

function serverError(
  status = HttpStatus.INTERNAL_SERVER_ERROR,
  code = ErrorCode.INTERNAL_ERROR,
): NormalizedError {
  return { status, code, message: GENERIC_SERVER_MESSAGE, isServerError: true };
}

// Nest's built-in HttpExceptions (including Passport's 401, ThrottlerException,
// body-parser's malformed-JSON 400, and route-not-found 404) carry either a
// string or `{ message: string | string[] }` as their response.
function fromHttpException(exception: HttpException): NormalizedError {
  const status = exception.getStatus();
  if (status >= 500) {
    return serverError(status, defaultCodeFor(status));
  }

  const response = exception.getResponse();
  let message: string | undefined;
  if (typeof response === 'string') {
    message = response;
  } else if (response && typeof response === 'object') {
    const raw = (response as { message?: unknown }).message;
    message = Array.isArray(raw) ? raw.join('; ') : (raw as string | undefined);
  }

  // Nest's stock messages ("Unauthorized", "Forbidden resource",
  // "ThrottlerException: Too Many Requests") aren't user-friendly; prefer ours.
  const friendly = DEFAULT_MESSAGE_BY_STATUS[status];
  const isStock =
    !message ||
    message === exception.name ||
    /^(Unauthorized|Forbidden resource|ThrottlerException.*)$/.test(message);

  return {
    status,
    code: defaultCodeFor(status),
    message: isStock && friendly ? friendly : (message ?? 'Request failed'),
    isServerError: false,
  };
}

function fromPrismaKnownError(
  error: Prisma.PrismaClientKnownRequestError,
): NormalizedError {
  switch (error.code) {
    case 'P2002': {
      // Unique constraint violation — a client-caused conflict.
      const target = error.meta?.target;
      const fields = Array.isArray(target) ? (target as string[]) : [];
      return {
        status: HttpStatus.CONFLICT,
        code: ErrorCode.RESOURCE_CONFLICT,
        message: fields.length
          ? `A record with this ${fields.join(', ')} already exists.`
          : 'This record already exists.',
        details: fields.map((field) => ({
          field,
          message: 'Must be unique',
        })),
        isServerError: false,
      };
    }
    case 'P2025':
      // "Record to update/delete does not exist."
      return {
        status: HttpStatus.NOT_FOUND,
        code: ErrorCode.NOT_FOUND,
        message: 'The requested resource was not found.',
        isServerError: false,
      };
    case 'P2003':
      // Foreign-key violation, e.g. deleting a MenuItem still referenced by
      // historical OrderItems (onDelete: Restrict).
      return {
        status: HttpStatus.CONFLICT,
        code: ErrorCode.RESOURCE_CONFLICT,
        message:
          'This record is still referenced by other data and cannot be changed.',
        isServerError: false,
      };
    default:
      return serverError();
  }
}

export function normalizeError(exception: unknown): NormalizedError {
  if (exception instanceof AppException) {
    return {
      status: exception.getStatus(),
      code: exception.code,
      message: exception.message,
      details: exception.details,
      isServerError: exception.getStatus() >= 500,
    };
  }

  if (exception instanceof HttpException) {
    return fromHttpException(exception);
  }

  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    return fromPrismaKnownError(exception);
  }

  // DB unreachable / pool exhausted — transient, worth a client retry.
  if (exception instanceof Prisma.PrismaClientInitializationError) {
    return serverError(
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.SERVICE_UNAVAILABLE,
    );
  }

  // Includes PrismaClientValidationError: DTO validation runs before any
  // query, so reaching Prisma with a malformed query is a server bug, not
  // bad client input.
  return serverError();
}
