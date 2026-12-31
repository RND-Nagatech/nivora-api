export interface Environment {
  NODE_ENV: 'development' | 'test' | 'production';
  HOST: string;
  PORT: number;
  LOG_LEVEL: 'log' | 'warn' | 'error' | 'debug';
  SWAGGER_ENABLED: boolean;
  MONGODB_URI: string;
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: number;
  CORS_ORIGINS: string[];
  TRUST_PROXY_HOPS: number;
  RESEND_API_KEY: string;
  RESEND_FROM_EMAIL: string;
  RESEND_TEST_RECIPIENT: string;
  PASSWORD_RESET_OTP_TTL_MINUTES: number;
  PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: number;
  SINGAPAY_ENABLED: 'true' | 'false';
  SINGAPAY_ENVIRONMENT: 'sandbox' | 'production';
  SINGAPAY_CLIENT_ID: string;
  SINGAPAY_CLIENT_SECRET: string;
  SINGAPAY_API_KEY: string;
  SINGAPAY_ACCOUNT_ID: string;
  SINGAPAY_HMAC_KEY: string;
}

export function validateEnvironment(
  input: Record<string, unknown>,
): Environment {
  const errors: string[] = [];
  function integer(
    key: string,
    fallback: number,
    min: number,
    max: number,
  ): number {
    const raw = input[key] ?? fallback;
    const value = typeof raw === 'number' ? raw : Number(raw);
    if (
      String(raw).trim() === '' ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    )
      errors.push(key);
    return value;
  }
  const mode = String(input.NODE_ENV ?? 'development');
  if (!['development', 'test', 'production'].includes(mode))
    errors.push('NODE_ENV');
  const logLevel = String(input.LOG_LEVEL ?? 'log');
  if (!['log', 'warn', 'error', 'debug'].includes(logLevel))
    errors.push('LOG_LEVEL');
  const swaggerRaw = input.SWAGGER_ENABLED ?? mode !== 'production';
  if (![true, false, 'true', 'false'].includes(swaggerRaw as boolean | string))
    errors.push('SWAGGER_ENABLED');
  const mongo = String(input.MONGODB_URI ?? '').trim();
  if (!/^mongodb(?:\+srv)?:\/\/\S+$/.test(mongo)) errors.push('MONGODB_URI');
  const origins = String(input.CORS_ORIGINS ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.origin !== origin ||
        url.username ||
        url.password ||
        (mode === 'production' && url.protocol !== 'https:')
      )
        errors.push('CORS_ORIGINS');
    } catch {
      errors.push('CORS_ORIGINS');
    }
  }
  const resendKey = String(input.RESEND_API_KEY ?? '').trim();
  const resendFrom = String(input.RESEND_FROM_EMAIL ?? '').trim();
  const testRecipient = String(input.RESEND_TEST_RECIPIENT ?? '').trim();
  if (mode === 'production' && (!resendKey || !resendFrom))
    errors.push('RESEND_API_KEY', 'RESEND_FROM_EMAIL');
  if (mode === 'production' && testRecipient)
    errors.push('RESEND_TEST_RECIPIENT');
  if (
    resendFrom &&
    (!/^(?:[^<>\r\n]+ <)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(resendFrom) ||
      /\r|\n/.test(resendFrom))
  )
    errors.push('RESEND_FROM_EMAIL');
  if (mode === 'production' && /@resend\.dev>?$/i.test(resendFrom))
    errors.push('RESEND_FROM_EMAIL');
  if (testRecipient && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testRecipient))
    errors.push('RESEND_TEST_RECIPIENT');
  const singaEnabled = String(input.SINGAPAY_ENABLED ?? 'false');
  const singaEnvironment = String(input.SINGAPAY_ENVIRONMENT ?? 'sandbox');
  if (!['true', 'false'].includes(singaEnabled))
    errors.push('SINGAPAY_ENABLED');
  if (!['sandbox', 'production'].includes(singaEnvironment))
    errors.push('SINGAPAY_ENVIRONMENT');
  if (singaEnabled === 'true') {
    for (const key of [
      'SINGAPAY_CLIENT_ID',
      'SINGAPAY_CLIENT_SECRET',
      'SINGAPAY_API_KEY',
      'SINGAPAY_ACCOUNT_ID',
      'SINGAPAY_HMAC_KEY',
    ])
      if (!String(input[key] ?? '').trim()) errors.push(key);
  }
  const mediaDriver = String(input.MEDIA_STORAGE_DRIVER ?? 'local');
  const fcmEnabled = String(input.FCM_ENABLED ?? 'false');
  if (!['local', 'firebase'].includes(mediaDriver))
    errors.push('MEDIA_STORAGE_DRIVER');
  if (!['true', 'false'].includes(fcmEnabled)) errors.push('FCM_ENABLED');
  if (mediaDriver === 'firebase' || fcmEnabled === 'true') {
    if (!String(input.FIREBASE_PROJECT_ID ?? '').trim())
      errors.push('FIREBASE_PROJECT_ID');
  }
  if (
    mediaDriver === 'firebase' &&
    !String(input.FIREBASE_STORAGE_BUCKET ?? '').trim()
  )
    errors.push('FIREBASE_STORAGE_BUCKET');
  const storagePrefix = String(input.FIREBASE_STORAGE_PREFIX ?? '').trim();
  if (storagePrefix && !/^[A-Za-z0-9_-]{1,64}$/.test(storagePrefix))
    errors.push('FIREBASE_STORAGE_PREFIX');
  integer('MEDIA_MAX_SIZE_MB', 5, 1, 25);
  const result: Environment = {
    NODE_ENV: mode as Environment['NODE_ENV'],
    RESEND_API_KEY: resendKey,
    RESEND_FROM_EMAIL: resendFrom,
    RESEND_TEST_RECIPIENT: testRecipient,
    PASSWORD_RESET_OTP_TTL_MINUTES: integer(
      'PASSWORD_RESET_OTP_TTL_MINUTES',
      5,
      1,
      60,
    ),
    PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: integer(
      'PASSWORD_RESET_RESEND_COOLDOWN_SECONDS',
      60,
      1,
      3600,
    ),
    SINGAPAY_ENABLED: singaEnabled as Environment['SINGAPAY_ENABLED'],
    SINGAPAY_ENVIRONMENT: singaEnvironment as Environment['SINGAPAY_ENVIRONMENT'],
    SINGAPAY_CLIENT_ID: String(input.SINGAPAY_CLIENT_ID ?? '').trim(),
    SINGAPAY_CLIENT_SECRET: String(input.SINGAPAY_CLIENT_SECRET ?? '').trim(),
    SINGAPAY_API_KEY: String(input.SINGAPAY_API_KEY ?? '').trim(),
    SINGAPAY_ACCOUNT_ID: String(input.SINGAPAY_ACCOUNT_ID ?? '').trim(),
    SINGAPAY_HMAC_KEY: String(input.SINGAPAY_HMAC_KEY ?? '').trim(),
    HOST: String(input.HOST ?? '0.0.0.0'),
    PORT: integer('PORT', 3200, 1, 65535),
    LOG_LEVEL: logLevel as Environment['LOG_LEVEL'],
    SWAGGER_ENABLED: swaggerRaw === true || swaggerRaw === 'true',
    MONGODB_URI: mongo,
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: integer(
      'MONGODB_SERVER_SELECTION_TIMEOUT_MS',
      5000,
      100,
      30000,
    ),
    CORS_ORIGINS: origins,
    TRUST_PROXY_HOPS: integer('TRUST_PROXY_HOPS', 0, 0, 5),
  };
  if (!result.HOST.trim()) errors.push('HOST');
  if (errors.length)
    throw new Error(
      `Konfigurasi environment tidak valid: ${[...new Set(errors)].join(', ')}. Periksa .env.example.`,
    );
  return result;
}

/** Batas ukuran satu foto/logo (MB). Default 5; dikunci 1-25. */
export function mediaMaxSizeMb(): number {
  const raw = Number(process.env.MEDIA_MAX_SIZE_MB);
  return Number.isInteger(raw) && raw >= 1 && raw <= 25 ? raw : 5;
}

export function mediaMaxSizeBytes(): number {
  return mediaMaxSizeMb() * 1024 * 1024;
}
