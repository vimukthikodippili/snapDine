import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { ErrorCode } from '@snapdine/types';
import { AppException } from './app.exception';
import { normalizeError } from './error-envelope';

const prismaError = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('db error', {
    code,
    clientVersion: '5.22.0',
    meta,
  });

describe('normalizeError', () => {
  it('passes AppException through unchanged', () => {
    const result = normalizeError(
      AppException.conflict(ErrorCode.QR_REVOKED, 'Rescan please', [
        { field: 'qr', message: 'old' },
      ]),
    );
    expect(result).toEqual({
      status: 409,
      code: ErrorCode.QR_REVOKED,
      message: 'Rescan please',
      details: [{ field: 'qr', message: 'old' }],
      isServerError: false,
    });
  });

  it("replaces Nest's stock messages with friendly ones", () => {
    expect(normalizeError(new UnauthorizedException())).toMatchObject({
      status: 401,
      code: ErrorCode.AUTH_UNAUTHENTICATED,
      message: 'You need to sign in to do that.',
    });
    expect(normalizeError(new ForbiddenException())).toMatchObject({
      status: 403,
      code: ErrorCode.AUTH_FORBIDDEN,
    });
    expect(normalizeError(new ThrottlerException())).toMatchObject({
      status: 429,
      code: ErrorCode.RATE_LIMITED,
      message: expect.not.stringContaining('ThrottlerException'),
    });
  });

  it('keeps a meaningful HttpException message and joins arrays', () => {
    expect(
      normalizeError(new BadRequestException(['a is bad', 'b is bad'])),
    ).toMatchObject({ status: 400, message: 'a is bad; b is bad' });
  });

  it('never exposes the message of a 5xx HttpException', () => {
    const result = normalizeError(
      new InternalServerErrorException('connection string = postgres://...'),
    );
    expect(result).toMatchObject({
      status: 500,
      code: ErrorCode.INTERNAL_ERROR,
      isServerError: true,
    });
    expect(result.message).not.toContain('postgres');
  });

  it('maps a Prisma unique violation to 409 with the conflicting fields', () => {
    expect(normalizeError(prismaError('P2002', { target: ['slug'] }))).toEqual({
      status: HttpStatus.CONFLICT,
      code: ErrorCode.RESOURCE_CONFLICT,
      message: 'A record with this slug already exists.',
      details: [{ field: 'slug', message: 'Must be unique' }],
      isServerError: false,
    });
  });

  it('maps record-not-found and foreign-key errors', () => {
    expect(normalizeError(prismaError('P2025'))).toMatchObject({
      status: 404,
      code: ErrorCode.NOT_FOUND,
    });
    expect(normalizeError(prismaError('P2003'))).toMatchObject({
      status: 409,
      code: ErrorCode.RESOURCE_CONFLICT,
    });
  });

  it('treats unexpected Prisma errors as server errors', () => {
    expect(normalizeError(prismaError('P2034'))).toMatchObject({
      status: 500,
      isServerError: true,
    });
  });

  it('reports an unreachable database as 503', () => {
    const error = new Prisma.PrismaClientInitializationError(
      "Can't reach database server",
      '5.22.0',
    );
    expect(normalizeError(error)).toMatchObject({
      status: 503,
      code: ErrorCode.SERVICE_UNAVAILABLE,
      isServerError: true,
    });
  });

  it('hides arbitrary thrown values behind a generic 500', () => {
    for (const thrown of [new TypeError('x is undefined'), 'boom', null]) {
      const result = normalizeError(thrown);
      expect(result).toMatchObject({
        status: 500,
        code: ErrorCode.INTERNAL_ERROR,
        isServerError: true,
      });
      expect(result.message).not.toMatch(/undefined|boom/);
    }
  });
});
