import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateEnvironment } from '../src/config/environment.js';

test('environment validates typed defaults without copying production credentials', () => {
  const config = validateEnvironment({
    MONGODB_URI: 'mongodb://localhost:27018/nivora',
    PORT: '3201',
  });
  assert.equal(config.PORT, 3201);
  assert.equal(config.SWAGGER_ENABLED, true);
  assert.deepEqual(config.CORS_ORIGINS, []);
  assert.equal(config.PASSWORD_RESET_OTP_TTL_MINUTES, 5);
  assert.equal(config.PASSWORD_RESET_RESEND_COOLDOWN_SECONDS, 60);
});
test('reset OTP durations are configurable and validated', () => {
  const base = { MONGODB_URI: 'mongodb://localhost/nivora' };
  const config = validateEnvironment({
    ...base,
    PASSWORD_RESET_OTP_TTL_MINUTES: '2',
    PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: '90',
  });
  assert.equal(config.PASSWORD_RESET_OTP_TTL_MINUTES, 2);
  assert.equal(config.PASSWORD_RESET_RESEND_COOLDOWN_SECONDS, 90);
  assert.throws(
    () =>
      validateEnvironment({
        ...base,
        PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: '0',
      }),
    /PASSWORD_RESET_RESEND_COOLDOWN_SECONDS/,
  );
  assert.throws(
    () => validateEnvironment({ ...base, PASSWORD_RESET_OTP_TTL_MINUTES: '0' }),
    /PASSWORD_RESET_OTP_TTL_MINUTES/,
  );
});
test('production Swagger is opt-in and CORS origins are exact HTTPS origins', () => {
  const config = validateEnvironment({
    NODE_ENV: 'production',
    RESEND_API_KEY: 'test-secret',
    RESEND_FROM_EMAIL: 'NIVORA <no-reply@example.com>',
    MONGODB_URI: 'mongodb://localhost/nivora',
    CORS_ORIGINS: 'https://app.example.com',
  });
  assert.equal(config.SWAGGER_ENABLED, false);
  assert.deepEqual(config.CORS_ORIGINS, ['https://app.example.com']);
  for (const origin of [
    '*',
    'http://app.example.com',
    'https://app.example.com/path',
    'https://name:password@app.example.com',
  ]) {
    assert.throws(
      () => validateEnvironment({ ...config, CORS_ORIGINS: origin }),
      /CORS_ORIGINS/,
    );
  }
});
test('invalid configuration reports field names, never submitted secret values', () => {
  assert.throws(
    () =>
      validateEnvironment({
        PORT: 'bad',
        MONGODB_URI: 'private-password-value',
        SWAGGER_ENABLED: 'yes',
      }),
    (error) => {
      assert(error instanceof Error);
      assert.match(error.message, /PORT/);
      assert.match(error.message, /MONGODB_URI/);
      assert(!error.message.includes('private-password-value'));
      return true;
    },
  );
});

test('validated configuration retains SingaPay settings for ConfigService', () => {
  const config = validateEnvironment({
    MONGODB_URI: 'mongodb://localhost/nivora',
    SINGAPAY_ENABLED: 'true',
    SINGAPAY_ENVIRONMENT: 'production',
    SINGAPAY_CLIENT_ID: 'test-id',
    SINGAPAY_CLIENT_SECRET: 'test-secret',
    SINGAPAY_API_KEY: 'test-api-key',
    SINGAPAY_ACCOUNT_ID: 'test-account',
    SINGAPAY_HMAC_KEY: 'test-hmac',
  });
  assert.equal(config.SINGAPAY_ENABLED, 'true');
  assert.equal(config.SINGAPAY_ENVIRONMENT, 'production');
  assert.equal(config.SINGAPAY_CLIENT_ID, 'test-id');
  assert.equal(config.SINGAPAY_CLIENT_SECRET, 'test-secret');
  assert.equal(config.SINGAPAY_API_KEY, 'test-api-key');
  assert.equal(config.SINGAPAY_ACCOUNT_ID, 'test-account');
  assert.equal(config.SINGAPAY_HMAC_KEY, 'test-hmac');
});
