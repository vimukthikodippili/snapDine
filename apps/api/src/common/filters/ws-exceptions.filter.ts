import { ArgumentsHost, Catch, Logger } from '@nestjs/common';
import { BaseWsExceptionFilter, WsException } from '@nestjs/websockets';
import {
  ApiErrorBody,
  ErrorCode,
  SOCKET_EXCEPTION_EVENT,
} from '@snapdine/types';
import type { Socket } from 'socket.io';
import { normalizeError } from '../errors';

// Gateway-scoped counterpart of AllExceptionsFilter: errors thrown from
// @SubscribeMessage handlers are emitted to the offending client as an
// `exception` event carrying the same ApiErrorBody shape as HTTP errors.
@Catch()
export class WsExceptionsFilter extends BaseWsExceptionFilter {
  private readonly logger = new Logger('WsExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const client = host.switchToWs().getClient<Socket>();

    // WsException carries a client-safe payload by design; anything else
    // goes through the shared HTTP-equivalent classification.
    const normalized =
      exception instanceof WsException
        ? {
            status: 400,
            code: ErrorCode.BAD_REQUEST,
            message: String(exception.getError()),
            isServerError: false,
            details: undefined,
          }
        : normalizeError(exception);

    const body: ApiErrorBody = {
      statusCode: normalized.status,
      code: normalized.code,
      message: normalized.message,
      ...(normalized.details?.length ? { details: normalized.details } : {}),
      timestamp: new Date().toISOString(),
    };

    if (normalized.isServerError) {
      this.logger.error(
        { socketId: client.id, code: normalized.code, err: exception },
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    client.emit(SOCKET_EXCEPTION_EVENT, body);
  }
}
