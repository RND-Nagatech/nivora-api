import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import {
  BadRequestException,
  Logger,
  type ArgumentsHost,
} from '@nestjs/common';
import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter.js';
import { requestIdMiddleware } from '../src/common/request-id.middleware.js';
import type { Request, Response } from 'express';

function filter(error: unknown) {
  let status = 0;
  let payload: unknown;
  const response = {
    status: (code: number) => {
      status = code;
      return response;
    },
    json: (body: unknown) => {
      payload = body;
    },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({ requestId: 'test-request' }),
    }),
  } as unknown as ArgumentsHost;
  new ApiExceptionFilter().catch(error, host);
  return { status, payload };
}
test('validation errors preserve messages and request ID', () => {
  assert.deepEqual(filter(new BadRequestException(['Nama wajib diisi'])), {
    status: 400,
    payload: {
      error: {
        code: 'VALIDATION_ERROR',
        message: ['Nama wajib diisi'],
        requestId: 'test-request',
      },
    },
  });
});
test('malformed/oversized JSON is a client error without echoing body', () => {
  assert.equal(
    filter({ type: 'entity.parse.failed', body: 'private' }).status,
    400,
  );
  assert.equal(
    filter({ type: 'entity.too.large', body: 'private' }).status,
    413,
  );
  assert(
    !JSON.stringify(
      filter({ type: 'entity.parse.failed', body: 'private' }),
    ).includes('private'),
  );
});
test('unexpected server errors do not leak stack traces or private messages', () => {
  const logger = mock.method(Logger.prototype, 'error', () => {});
  try {
    const result = filter(new Error('private-password'));
    assert.equal(result.status, 500);
    assert(!JSON.stringify(result.payload).includes('private-password'));
    assert(!JSON.stringify(result.payload).includes('stack'));
  } finally {
    logger.mock.restore();
  }
});
test('unsafe request IDs are replaced with a server UUID', () => {
  const request = {
    headers: { 'x-request-id': 'unsafe\r\nvalue' },
  } as unknown as Request;
  let id = '';
  let next = false;
  requestIdMiddleware(
    request,
    {
      setHeader: (_key: string, value: string) => {
        id = value;
      },
    } as Response,
    () => {
      next = true;
    },
  );
  assert(next);
  assert.match(id, /^[0-9a-f-]{36}$/);
});
