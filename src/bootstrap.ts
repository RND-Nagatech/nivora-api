import { ConsoleLogger, ValidationPipe, type LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import type { Environment } from './config/environment.js';
import { API_PREFIX } from './common/api.js';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { ApiResponseInterceptor } from './common/interceptors/api-response.interceptor.js';
import { RequestLoggingInterceptor } from './common/interceptors/request-logging.interceptor.js';
import { requestIdMiddleware } from './common/request-id.middleware.js';
export async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    abortOnError: false,
    bodyParser: false,
  });
  const config = app.get(ConfigService<Environment, true>);
  const logLevels: Record<Environment['LOG_LEVEL'], LogLevel[]> = {
    error: ['error'],
    warn: ['error', 'warn'],
    log: ['error', 'warn', 'log'],
    debug: ['error', 'warn', 'log', 'debug'],
  };
  app.useLogger(
    new ConsoleLogger({
      json: config.get('NODE_ENV', { infer: true }) === 'production',
      logLevels: logLevels[config.get('LOG_LEVEL', { infer: true })],
    }),
  );
  app
    .getHttpAdapter()
    .getInstance()
    .set('trust proxy', config.get('TRUST_PROXY_HOPS', { infer: true }));
  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(
    json({
      limit: '256kb',
      verify: (req, _res, buffer) => {
        if (req.url === '/api/v1/subscriptions/webhooks/singapay')
          (
            req as import('@nestjs/common').RawBodyRequest<
              import('express').Request
            >
          ).rawBody = Buffer.from(buffer);
      },
    }),
  );
  app.use(urlencoded({ extended: false, limit: '256kb' }));
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: false,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'Idempotency-Key',
    ],
    exposedHeaders: ['X-Request-Id'],
  });
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      validationError: { target: false, value: false },
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalInterceptors(
    new RequestLoggingInterceptor(),
    new ApiResponseInterceptor(),
  );
  app.enableShutdownHooks();
  const httpServer = app.getHttpServer();
  httpServer.requestTimeout = 30000;
  httpServer.headersTimeout = 10000;
  httpServer.keepAliveTimeout = 5000;
  if (config.get('SWAGGER_ENABLED', { infer: true })) {
    const options = new DocumentBuilder()
      .setTitle('NIVORA API')
      .setDescription('Foundation: hanya endpoint Health yang aktif.')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup(`${API_PREFIX}/docs`, app, () =>
      SwaggerModule.createDocument(app, options),
    );
  }
  const port = config.get('PORT', { infer: true });
  await app.listen(port, config.get('HOST', { infer: true }));
  const readyLog = new ConsoleLogger('Bootstrap', {
    logLevels: ['log', 'error', 'warn'],
  });
  readyLog.log(`API listening on port ${port}`);
  readyLog.log(`API: http://localhost:${port}/${API_PREFIX}`);
  readyLog.log(`Health: http://localhost:${port}/${API_PREFIX}/health/ready`);
  if (config.get('SWAGGER_ENABLED', { infer: true }))
    readyLog.log(`Swagger: http://localhost:${port}/${API_PREFIX}/docs`);
}
