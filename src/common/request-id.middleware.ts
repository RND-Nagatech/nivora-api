import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { RequestContext } from './request-context.js';
export function requestIdMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const supplied = request.headers['x-request-id'];
  const requestId =
    typeof supplied === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(supplied)
      ? supplied
      : randomUUID();
  (request as RequestContext).requestId = requestId;
  response.setHeader('X-Request-Id', requestId);
  next();
}
