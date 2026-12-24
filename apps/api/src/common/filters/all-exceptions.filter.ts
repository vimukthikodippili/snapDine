import { ArgumentsHost, Catch, ExceptionFilter, Logger } from '@nestjs/common';
import { ApiErrorBody } from '@snapdine/types';
import type { Request, Response } from 'express';
import { normalizeError } from '../errors';
import { redactUrl } from '../logging/logger.config';

// The single place every HTTP error is turned into a response. Registered
// globally (APP_FILTER), so controllers/services just throw — AppException
// for expected failures, anything else for bugs — and never hand-build
// error responses.
//
// Contract: every non-2xx response has the ApiErrorBody shape, 5xx bodies
// never contain internal details, and every error is logged once with the
// request id that is also returned to the client (for support tickets).
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    // WebSocket errors are handled by WsExceptionsFilter on the gateway;
    // anything else non-HTTP is rethrown to Nest's default handling.
    if (host.getType() !== 'http') {
      throw exception;
    }

    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const normalized = normalizeError(exception);
    const requestId = request.id ? String(request.id) : undefined;

    const body: ApiErrorBody = {
      statusCode: normalized.status,
      code: normalized.code,
      message: normalized.message,
      ...(normalized.details?.length ? { details: normalized.details } : {}),
      path: request.originalUrl ?? request.url,
      timestamp: new Date().toISOString(),
      requestId,
    };

    const logContext = {
      requestId,
      method: request.method,
      path: redactUrl(body.path),
      status: normalized.status,
      code: normalized.code,
    };
    if (normalized.isServerError) {
      this.logger.error(
        { ...logContext, err: exception },
        exception instanceof Error ? exception.stack : String(exception),
      );
    } else {
      this.logger.warn({ ...logContext, message: normalized.message });
    }

    // The audit trail's request-level entry records the code (Module 12).
    if (response.locals) response.locals.errorCode = normalized.code;

    if (response.headersSent) {
      return;
    }
    response.status(normalized.status).json(body);
  }
}
