import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Socket } from 'socket.io';
import { ErrorCode, GuestJwtPayload, JwtPayload } from '@snapdine/types';
import { AuthConfig } from '../../config/config.type';

export type SocketAuthPayload = (JwtPayload | GuestJwtPayload) & {
  exp?: number;
};

// Exactly one of `payload` / `error` is set. (A plain shape rather than a
// discriminated union: this project compiles without strictNullChecks, where
// boolean-discriminant narrowing doesn't apply.)
export interface SocketAuthResult {
  payload?: SocketAuthPayload;
  error?: { code: ErrorCode; message: string };
}

// Socket.IO handshakes don't go through Nest's HTTP guard pipeline or
// Passport, so authentication is done by hand: accept either a staff access
// token or a guest session token, each verified with its own secret and
// required to carry the matching `typ` claim.
@Injectable()
export class WsAuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  private get authConfig(): AuthConfig {
    return this.configService.get<AuthConfig>('auth')!;
  }

  authenticate(client: Socket): SocketAuthResult {
    const token = this.extractToken(client);
    if (!token) {
      return {
        error: {
          code: ErrorCode.AUTH_UNAUTHENTICATED,
          message: 'A session token is required to connect.',
        },
      };
    }

    let sawExpired = false;
    const candidates: Array<[string, SocketAuthPayload['typ']]> = [
      [this.authConfig.jwtSecret, 'staff'],
      [this.authConfig.guestJwtSecret, 'guest'],
    ];
    for (const [secret, typ] of candidates) {
      try {
        const payload = this.jwtService.verify<SocketAuthPayload>(token, {
          secret,
        });
        if (payload.typ === typ) {
          return { payload };
        }
      } catch (error) {
        if ((error as Error).name === 'TokenExpiredError') sawExpired = true;
      }
    }

    return {
      error: sawExpired
        ? {
            code: ErrorCode.AUTH_TOKEN_EXPIRED,
            message: 'Your session has expired.',
          }
        : {
            code: ErrorCode.AUTH_TOKEN_INVALID,
            message: 'Your session is invalid.',
          },
    };
  }

  private extractToken(client: Socket): string | undefined {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === 'string' && authToken) return authToken;

    const header = client.handshake.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      return header.slice('Bearer '.length);
    }

    return undefined;
  }
}
