import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import type { RequestContext } from '../request-context.js';
const statusCodes: Record<number, string> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  402: 'SUBSCRIPTION_REQUIRED',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',
};
// Only these operational messages may be returned for a 503.
const serviceMessages: Record<string, string> = {
  STORE_PAYMENT_INDEXES_REQUIRED:
    'Pembayaran toko belum siap. Hubungi pengelola layanan.',
  INSPECTION_INDEXES_REQUIRED:
    'Pengecekan belum siap digunakan. Hubungi pengelola layanan.',
  CONSIGNMENT_INDEXES_REQUIRED:
    'Index penitipan belum siap. Hubungi pengelola layanan.',
  CONSIGNMENT_INDEX_CHECK_FAILED:
    'Index penitipan belum dapat diperiksa. Hubungi pengelola layanan.',
  SUBSCRIPTION_SETUP_REQUIRED:
    'Katalog langganan belum siap. Hubungi pengelola layanan.',
  SUBSCRIPTION_NOT_READY:
    'Data langganan belum siap. Hubungi pengelola layanan.',
};
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<RequestContext>();
    const parserType =
      exception && typeof exception === 'object' && 'type' in exception
        ? exception.type
        : null;
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : parserType === 'entity.parse.failed'
          ? 400
          : parserType === 'entity.too.large'
            ? 413
            : 500;
    const body =
      exception instanceof HttpException ? exception.getResponse() : null;
    const detail =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>)
        : {};
    const validation =
      status === 400 &&
      Array.isArray(detail.message) &&
      detail.message.every((x) => typeof x === 'string');
    const serviceMessage =
      status === 503 &&
      typeof detail.code === 'string' &&
      Object.hasOwn(serviceMessages, detail.code)
        ? serviceMessages[detail.code]
        : undefined;
    const safeMessage =
      serviceMessage ??
      (status < 500 && (typeof detail.message === 'string' || validation)
        ? detail.message
        : status < 500 && typeof body === 'string'
          ? body
          : status === 400
            ? 'Format permintaan tidak valid.'
            : status === 413
              ? 'Ukuran permintaan terlalu besar.'
              : status === 503
                ? 'Layanan belum siap. Silakan coba kembali.'
                : 'Terjadi kesalahan pada layanan.');
    const code =
      typeof detail.code === 'string' && /^[A-Z_]{1,80}$/.test(detail.code)
        ? detail.code
        : (statusCodes[status] ?? 'INTERNAL_ERROR');
    if (status >= 500)
      this.logger.error({
        event: 'request.failed',
        status,
        requestId: request.requestId,
        errorType: exception instanceof Error ? exception.name : 'Unknown',
        code,
      });
    response.status(status).json({
      error: { code, message: safeMessage, requestId: request.requestId },
    });
  }
}
