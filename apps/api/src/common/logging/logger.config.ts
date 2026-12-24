import { randomUUID } from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import type { Params } from 'nestjs-pino';

const REQUEST_ID_HEADER = 'x-request-id';

// QR tokens are bearer credentials that travel in URL paths � anyone holding
// one can open a guest session. Strip them from anything that gets logged.
export function redactUrl(url: string): string {
  return url.replace(/(\/tables\/)[^/?]+(\/session)/, '$1[QR]$2');
}
// Accept a caller-supplied id (e.g. from a load balancer) only if it looks
// like an id — never echo arbitrary header content back into logs.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

export function buildLoggerParams(options: {
  pretty: boolean;
  level: string;
}): Params {
  return {
    pinoHttp: {
      level: options.level,
      genReqId: (req: IncomingMessage, res: ServerResponse) => {
        const incoming = req.headers[REQUEST_ID_HEADER];
        const id =
          typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming)
            ? incoming
            : randomUUID();
        res.setHeader(REQUEST_ID_HEADER, id);
        return id;
      },
      // Tokens and passwords must never reach log storage.
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.body.password',
          'req.body.refreshToken',
          'res.headers["set-cookie"]',
        ],
        censor: '[REDACTED]',
      },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: redactUrl(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url === '/health' },
      // Human-readable in local dev only; JSON everywhere else (production
      // log shipping, and tests � the pretty transport runs in a worker
      // thread that Jest would flag as an open handle).
      transport: !options.pretty
        ? undefined
        : {
            target: 'pino-pretty',
            options: { singleLine: true, translateTime: 'SYS:HH:MM:ss' },
          },
    },
  };
}
