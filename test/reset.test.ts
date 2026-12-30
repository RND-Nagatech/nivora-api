import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ResetService } from '../src/modules/auth/reset.service.js';
import { AuthRepository } from '../src/modules/auth/auth.repository.js';
import { ResetRepository } from '../src/modules/auth/reset.repository.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { ResendMailService } from '../src/modules/auth/resend-mail.service.js';
import { ConfigService } from '@nestjs/config';
import { ConflictException } from '@nestjs/common';
import {
  ForgotPasswordDto,
  VerifyResetOtpDto,
  ResetPasswordDto,
} from '../src/modules/auth/reset.dto.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
function setup(otpTtlMinutes = 5, resendCooldownSeconds = 60) {
  const issued: {
    emailHash?: string;
    otpHash?: string;
    otpSalt?: string;
    otpExpiresInSeconds?: number;
    resendAfterSeconds?: number;
  } = {};
  let delivered = '';
  let deliveredTtl = 0;
  let consumed = '';
  const auth = {
    assertIndexes: async () => {},
    findUser: async () => ({
      _id: 'USR-000001',
      email: 'owner@example.test',
      status: 'active',
    }),
  };
  const resets = {
    assertIndexes: async () => {},
    issue: async (v: {
      emailHash: string;
      otpHash: string;
      otpSalt: string;
    }) => {
      Object.assign(issued, v);
    },
    revokeUndelivered: async () => {},
    challenge: async () => ({
      otpHash: issued.otpHash,
      otpSalt: issued.otpSalt,
      otpExpiresAt: new Date(Date.now() + 300000),
      cooldownUntil: new Date(Date.now() + resendCooldownSeconds * 1000),
      attempts: 0,
    }),
    wrongOtp: async () => {},
    verify: async () => true,
    currentPasswordHash: async () => 'previous-hash',
    complete: async (_token: string, hash: string, previousHash: string) => {
      assert.equal(previousHash, 'previous-hash');
      consumed = hash;
    },
  };
  const mail = {
    send: async (_to: string, otp: string, expiresInSeconds: number) => {
      delivered = otp;
      deliveredTtl = expiresInSeconds;
    },
  };
  const passwords = {
    hash: async () => 'pbkdf2-hash',
    verify: async (password: string, stored: string) =>
      stored === 'previous-hash' && password === 'previous-password',
  };
  const service = new ResetService(
    auth as unknown as AuthRepository,
    resets as unknown as ResetRepository,
    passwords as unknown as PasswordService,
    mail as ResendMailService,
    new ConfigService({
      PASSWORD_RESET_OTP_TTL_MINUTES: otpTtlMinutes,
      PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: resendCooldownSeconds,
    }),
  );
  return {
    service,
    issued,
    get delivered() {
      return delivered;
    },
    get deliveredTtl() {
      return deliveredTtl;
    },
    get consumed() {
      return consumed;
    },
    mail,
    resets,
  };
}
test('reset OTP is issued, verified once and completed with a hash', async () => {
  const fake = setup();
  const sent = await fake.service.forgot({ email: 'OWNER@EXAMPLE.TEST' });
  assert.equal(sent.otpExpiresInSeconds, 300);
  assert.equal(sent.resendAfterSeconds, 60);
  assert.match(fake.delivered, /^\d{6}$/);
  assert.match(fake.issued.otpHash!, /^[a-f0-9]{64}$/);
  assert.notEqual(fake.issued.otpHash, fake.delivered);
  const verified = await fake.service.verify({
    email: 'owner@example.test',
    otp: fake.delivered,
  });
  assert.match(verified.resetToken, /^[A-Za-z0-9_-]{43}$/);
  await fake.service.reset({
    resetToken: verified.resetToken,
    newPassword: 'long-new-password',
    passwordConfirmation: 'long-new-password',
  });
  assert.equal(fake.consumed, 'pbkdf2-hash');
});
test('reset OTP durations follow backend configuration', async () => {
  const fake = setup(2, 90);
  const sent = await fake.service.forgot({ email: 'owner@example.test' });
  assert.equal(sent.otpExpiresInSeconds, 120);
  assert.equal(sent.resendAfterSeconds, 90);
  assert.equal(fake.issued.otpExpiresInSeconds, 120);
  assert.equal(fake.issued.resendAfterSeconds, 90);
  assert.equal(fake.deliveredTtl, 120);
});
test('reset rejects the previous password without consuming the token', async () => {
  const fake = setup();
  await fake.service.forgot({ email: 'owner@example.test' });
  const { resetToken } = await fake.service.verify({
    email: 'owner@example.test',
    otp: fake.delivered,
  });
  await assert.rejects(
    () =>
      fake.service.reset({
        resetToken,
        newPassword: 'previous-password',
        passwordConfirmation: 'previous-password',
      }),
    (error) => {
      assert(error instanceof ConflictException);
      assert.equal(error.getStatus(), 409);
      assert.deepEqual(error.getResponse(), {
        code: 'PASSWORD_REUSED',
        message: 'Password baru tidak boleh sama dengan password sebelumnya.',
      });
      return true;
    },
  );
  assert.equal(fake.consumed, '');
  await fake.service.reset({
    resetToken,
    newPassword: 'different-password',
    passwordConfirmation: 'different-password',
  });
  assert.equal(fake.consumed, 'pbkdf2-hash');
});
test('reset rejects wrong OTP and mismatched confirmation', async () => {
  const fake = setup();
  await fake.service.forgot({ email: 'owner@example.test' });
  await assert.rejects(() =>
    fake.service.verify({ email: 'owner@example.test', otp: 'ABCDEF' }),
  );
  await assert.rejects(() =>
    fake.service.reset({
      resetToken: 'x'.repeat(43),
      newPassword: 'long-new-password',
      passwordConfirmation: 'other-password',
    }),
  );
});
test('reset DTOs reject malformed input', async () => {
  assert.ok(
    (await validate(plainToInstance(ForgotPasswordDto, { email: 'bad' })))
      .length > 0,
  );
  assert.ok(
    (
      await validate(
        plainToInstance(VerifyResetOtpDto, { email: 'x@y.com', otp: '123' }),
      )
    ).length > 0,
  );
  assert.ok(
    (
      await validate(
        plainToInstance(ResetPasswordDto, {
          resetToken: 'short',
          newPassword: 'short',
          passwordConfirmation: 'short',
        }),
      )
    ).length > 0,
  );
});
