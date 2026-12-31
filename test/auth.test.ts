import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuthService, tokenHash } from '../src/modules/auth/auth.service.js';
import { LEGAL_VERSION } from '../src/modules/auth/legal-version.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { AuthRepository } from '../src/modules/auth/auth.repository.js';
import { LoginDto, RegisterDto } from '../src/modules/auth/auth.dto.js';
import {
  loginIdentifier,
  type AuthUser,
  type AuthSession,
} from '../src/modules/auth/auth.rules.js';
import { userSchema, sessionSchema } from '../src/modules/auth/auth.schemas.js';

class FakeRepository {
  user: AuthUser | null = {
    _id: 'USR-000001',
    name: 'Owner',
    email: 'owner@example.test',
    status: 'active',
    passwordHash: 'test-hash',
  };
  session: Record<string, unknown> | null = null;
  kickedOther = false;
  identifier: unknown;
  async assertIndexes() {}
  async findUser(filter: Record<string, unknown>) {
    this.identifier = filter;
    return this.user && (!filter.status || this.user.status === filter.status)
      ? this.user
      : null;
  }
  async createSession(value: Record<string, unknown>) {
    this.session = { _id: 'session-test', ...value };
    return { kickedOther: this.kickedOther };
  }
  async createUser(input: {
    name: string;
    email: string;
    phone?: string;
    passwordHash: string;
  }) {
    this.user = { _id: 'USR-000001', ...input, status: 'active' };
    return this.user;
  }
  async findSession(hash: string, now: Date) {
    const s = this.session;
    return s &&
      s.accessHash === hash &&
      !s.revokedAt &&
      (s.accessExpiresAt as Date) > now &&
      (s.expiresAt as Date) > now
      ? (s as unknown as AuthSession)
      : null;
  }
  async rotateSession(
    hash: string,
    now: Date,
    values: Record<string, unknown>,
  ) {
    const s = this.session;
    if (
      !s ||
      s.refreshHash !== hash ||
      s.revokedAt ||
      (s.expiresAt as Date) <= now
    )
      return null;
    const previous = { ...s };
    Object.assign(s, values);
    return previous as unknown as AuthSession;
  }
  async revoke(_id: string, now: Date) {
    if (this.session?._id === _id) this.session.revokedAt = now;
  }
  async revokeRefresh(hash: string, now: Date) {
    if (this.session?.refreshHash === hash) this.session.revokedAt = now;
  }
}
const passwords = {
  verify: async (password: string, hash?: string) =>
    password === 'valid-password' && hash === 'test-hash',
};
function setup() {
  const repository = new FakeRepository();
  return {
    repository,
    auth: new AuthService(
      repository as unknown as AuthRepository,
      passwords as PasswordService,
    ),
  };
}

test('password storage uses salted PBKDF2 and rejects wrong/malformed values', async () => {
  const service = new PasswordService();
  const hash = await service.hash('test-password-never-a-real-account');
  assert.match(hash, /^pbkdf2-sha256\$600000\$/);
  assert.ok(!hash.includes('test-password'));
  assert.equal(
    await service.verify('test-password-never-a-real-account', hash),
    true,
  );
  assert.equal(await service.verify('wrong-password', hash), false);
  assert.equal(await service.verify('anything', 'invalid'), false);
});

test('registration creates a public account without automatic session or plaintext password', async () => {
  const repository = new FakeRepository();
  const auth = new AuthService(
    repository as unknown as AuthRepository,
    new PasswordService(),
  );
  const result = await auth.register({
    acceptedTerms: true,
    termsVersion: LEGAL_VERSION,
    name: ' Owner ',
    email: 'owner@example.test',
    phone: '081234567890',
    password: 'long-test-password',
    passwordConfirmation: 'long-test-password',
  });
  assert.equal(result.user.name, 'Owner');
  assert.equal(result.user.phone, '+6281234567890');
  assert.equal('passwordHash' in result.user, false);
  assert.match(repository.user!.passwordHash!, /^pbkdf2-sha256\$600000\$/);
  assert.equal(repository.session, null);
});

test('change password verifies old secret, rejects reuse and updates only after validation', async () => {
  const repository = new FakeRepository();
  let changed: unknown;
  (
    repository as FakeRepository & {
      changePassword: (
        id: string,
        oldHash: string,
        newHash: string,
      ) => Promise<void>;
    }
  ).changePassword = async (id, oldHash, newHash) => {
    changed = { id, oldHash, newHash };
  };
  const auth = new AuthService(
    repository as unknown as AuthRepository,
    {
      verify: async (password: string, hash: string) =>
        password === 'old-secret' && hash === 'test-hash',
      hash: async () => 'new-hash',
    } as unknown as PasswordService,
  );
  const input = {
    currentPassword: 'old-secret',
    newPassword: 'different-long-password',
    newPasswordConfirmation: 'different-long-password',
  };
  await assert.rejects(
    () =>
      auth.changePassword('USR-000001', { ...input, currentPassword: 'wrong' }),
    UnauthorizedException,
  );
  await assert.rejects(
    () =>
      auth.changePassword('USR-000001', {
        ...input,
        newPassword: 'old-secret',
        newPasswordConfirmation: 'old-secret',
      }),
    ConflictException,
  );
  await assert.rejects(
    () =>
      auth.changePassword('USR-000001', {
        ...input,
        newPasswordConfirmation: 'mismatch',
      }),
    BadRequestException,
  );
  assert.equal(changed, undefined);
  await auth.changePassword('USR-000001', input);
  assert.deepEqual(changed, {
    id: 'USR-000001',
    oldHash: 'test-hash',
    newHash: 'new-hash',
  });
});

test('login normalizes identifiers and never stores raw tokens or exposes password hash', async () => {
  const { auth, repository } = setup();
  const result = await auth.login({
    identifier: ' OWNER@EXAMPLE.TEST ',
    password: 'valid-password',
    rememberMe: false,
  });
  assert.deepEqual(repository.identifier, { email: 'owner@example.test' });
  assert.match(result.accessToken, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(repository.session!.accessHash, result.accessToken);
  assert.equal(repository.session!.accessHash, tokenHash(result.accessToken));
  assert.equal('passwordHash' in result.user, false);
  assert.ok(result.expiresAt.getTime() - Date.now() <= 12 * 60 * 60_000);
  assert.deepEqual(loginIdentifier('081234567890'), {
    phone: '+6281234567890',
  });
});

test('login passes installation id into the session and announces a kicked device', async () => {
  const { auth, repository } = setup();
  const result = await auth.login({
    identifier: 'owner@example.test',
    password: 'valid-password',
    installationId: '3f2e7d1a-9b4c-4d8e-8f1a-2b3c4d5e6f7a',
  });
  assert.equal(
    repository.session!.deviceId,
    '3f2e7d1a-9b4c-4d8e-8f1a-2b3c4d5e6f7a',
  );
  assert.equal('sessionNotice' in result, false);
  repository.kickedOther = true;
  const kicked = await auth.login({
    identifier: 'owner@example.test',
    password: 'valid-password',
  });
  assert.match(kicked.sessionNotice!, /Batas perangkat/);
  assert.equal(repository.session!.deviceId, undefined);
});

test('login DTO validates installation id format', async () => {
  const valid = plainToInstance(LoginDto, {
    identifier: 'owner@example.test',
    password: 'x',
    installationId: '3f2e7d1a-9b4c-4d8e-8f1a-2b3c4d5e6f7a',
  });
  assert.equal((await validate(valid)).length, 0);
  for (const bad of ['ab', 'a b c d e f g h', 'x'.repeat(65)]) {
    const invalid = plainToInstance(LoginDto, {
      identifier: 'owner@example.test',
      password: 'x',
      installationId: bad,
    });
    assert.equal((await validate(invalid)).length, 1);
  }
});

test('invalid password, missing and disabled users cannot authenticate', async () => {
  const { auth, repository } = setup();
  await assert.rejects(
    auth.login({ identifier: 'owner@example.test', password: 'wrong' }),
    UnauthorizedException,
  );
  repository.user!.status = 'disabled';
  await assert.rejects(
    auth.login({
      identifier: 'owner@example.test',
      password: 'valid-password',
    }),
    UnauthorizedException,
  );
  repository.user = null;
  await assert.rejects(
    auth.login({
      identifier: 'owner@example.test',
      password: 'valid-password',
    }),
    UnauthorizedException,
  );
  assert.equal(repository.session, null);
});

test('refresh consumes old credentials once, access expires independently, logout revokes session', async () => {
  const { auth, repository } = setup();
  const first = await auth.login({
    identifier: 'owner@example.test',
    password: 'valid-password',
  });
  repository.session!.accessExpiresAt = new Date(0);
  await assert.rejects(
    auth.authenticate(`Bearer ${first.accessToken}`),
    UnauthorizedException,
  );
  const results = await Promise.allSettled([
    auth.refresh(first.refreshToken),
    auth.refresh(first.refreshToken),
  ]);
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1,
  );
  const success = results.find((result) => result.status === 'fulfilled');
  assert.ok(success?.status === 'fulfilled');
  const rotated = success.value;
  await assert.rejects(
    auth.authenticate(`Bearer ${first.accessToken}`),
    UnauthorizedException,
  );
  assert.equal(
    (await auth.authenticate(`Bearer ${rotated.accessToken}`)).user._id,
    'USR-000001',
  );
  await auth.logout(rotated.refreshToken);
  await auth.logout(rotated.refreshToken);
  await assert.rejects(
    auth.authenticate(`Bearer ${rotated.accessToken}`),
    UnauthorizedException,
  );
  await assert.rejects(
    auth.refresh(rotated.refreshToken),
    UnauthorizedException,
  );
});

test('DTOs reject unknown scope/injection input; auth schemas preserve registry names and private hashes', async () => {
  const dto = plainToInstance(LoginDto, {
    identifier: { $ne: null },
    password: 'x',
    workspaceId: 'foreign',
  });
  assert.ok(
    (await validate(dto, { whitelist: true, forbidNonWhitelisted: true }))
      .length >= 2,
  );
  const register = plainToInstance(RegisterDto, {
    acceptedTerms: true,
    termsVersion: 'v1',
    name: 'Owner',
    email: ' OWNER@EXAMPLE.TEST ',
    password: 'long-test-password',
    passwordConfirmation: 'long-test-password',
  });
  assert.equal((await validate(register)).length, 0);
  assert.equal(register.email, 'owner@example.test');
  assert.equal(userSchema.get('collection'), 'tm_user');
  assert.equal(sessionSchema.get('collection'), 'ts_sesi_login');
  assert.equal(userSchema.path('hash_password').options.select, false);
  assert.equal(sessionSchema.path('hash_token_refresh').options.select, false);
  assert.ok(
    userSchema
      .indexes()
      .some(
        ([key, options]) =>
          key.no_hp === 1 && options.unique && options.partialFilterExpression,
      ),
  );
});

test('registration requires current legal consent before creating an account', async () => {
  const { auth, repository } = setup();
  repository.user = null;
  const input = {
    name: 'Owner',
    email: 'owner@example.test',
    password: 'long-test-password',
    passwordConfirmation: 'long-test-password',
    acceptedTerms: false,
    termsVersion: 'v1',
  };
  await assert.rejects(() => auth.register(input));
  await assert.rejects(() =>
    auth.register({ ...input, acceptedTerms: true, termsVersion: 'old' }),
  );
  assert.equal(repository.user, null);
});
