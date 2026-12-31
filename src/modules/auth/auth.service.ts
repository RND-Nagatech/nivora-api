import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AuthRepository } from './auth.repository.js';
import { PasswordService } from './password.service.js';
import {
  loginIdentifier,
  normalizePhone,
  publicUser,
  type AuthPrincipal,
} from './auth.rules.js';
import type {
  ChangePasswordDto,
  DeleteAccountDto,
  LoginDto,
  RegisterDto,
} from './auth.dto.js';

import { LEGAL_VERSION } from './legal-version.js';
export const ACCESS_TTL_MS = 15 * 60_000;
const SHORT_SESSION_MS = 12 * 60 * 60_000;
const REMEMBERED_SESSION_MS = 30 * 24 * 60 * 60_000;
export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
function token(): string {
  return randomBytes(32).toString('base64url');
}
const invalid = () =>
  new UnauthorizedException('Email, nomor HP, atau password tidak sesuai.');

@Injectable()
export class AuthService {
  constructor(
    private readonly repository: AuthRepository,
    private readonly passwords: PasswordService,
  ) {}

  async deleteAccount(userId: string, dto: DeleteAccountDto): Promise<void> {
    const user = await this.repository.findUser(
      { _id: userId, status: 'active' },
      true,
    );
    if (
      !user ||
      !(await this.passwords.verify(dto.password, user.passwordHash))
    )
      throw new UnauthorizedException('Password akun tidak sesuai.');
    await this.repository.deleteAccount(userId);
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    if (dto.newPassword !== dto.newPasswordConfirmation)
      throw new BadRequestException('Konfirmasi password baru tidak sesuai.');
    const user = await this.repository.findUser(
      { _id: userId, status: 'active' },
      true,
    );
    if (
      !user ||
      !(await this.passwords.verify(dto.currentPassword, user.passwordHash))
    )
      throw new UnauthorizedException('Password saat ini tidak sesuai.');
    if (await this.passwords.verify(dto.newPassword, user.passwordHash))
      throw new ConflictException(
        'Password baru tidak boleh sama dengan password sebelumnya.',
      );
    await this.repository.changePassword(
      userId,
      user.passwordHash!,
      await this.passwords.hash(dto.newPassword),
    );
  }

  async register(dto: RegisterDto) {
    await this.repository.assertIndexes();
    if (dto.termsVersion !== LEGAL_VERSION)
      throw new BadRequestException(
        'Versi ketentuan berubah. Perbarui aplikasi untuk melanjutkan.',
      );
    if (dto.acceptedTerms !== true)
      throw new BadRequestException(
        'Setujui Syarat & Ketentuan dan Kebijakan Privasi.',
      );
    const name = dto.name.trim();
    if (!name || dto.password !== dto.passwordConfirmation)
      throw new BadRequestException(
        'Nama atau konfirmasi password tidak valid.',
      );
    const phone = dto.phone == null ? undefined : normalizePhone(dto.phone);
    if (phone === null)
      throw new BadRequestException('Nomor HP Indonesia tidak valid.');
    try {
      const user = await this.repository.createUser({
        name,
        email: dto.email.trim().toLowerCase(),
        ...(phone ? { phone } : {}),
        passwordHash: await this.passwords.hash(dto.password),
        termsVersion: LEGAL_VERSION,
        termsAcceptedAt: new Date(),
      });
      return { user: publicUser(user) };
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      ) {
        throw new ConflictException(
          'Akun dengan email atau nomor HP tersebut sudah tersedia. Silakan masuk.',
        );
      }
      throw error;
    }
  }

  async login(dto: LoginDto) {
    const identifier = loginIdentifier(dto.identifier);
    await this.repository.assertIndexes();
    const user = await this.repository.findUser(identifier, true);
    const verified = await this.passwords.verify(
      dto.password,
      user?.passwordHash,
    );
    if (!user || !verified || user.status !== 'active') throw invalid();
    const now = Date.now();
    const accessToken = token(),
      refreshToken = token();
    const accessExpiresAt = new Date(now + ACCESS_TTL_MS);
    const expiresAt = new Date(
      now +
        ((dto.rememberMe ?? true) ? REMEMBERED_SESSION_MS : SHORT_SESSION_MS),
    );
    const { kickedOther } = await this.repository.createSession({
      userId: user._id,
      accessHash: tokenHash(accessToken),
      refreshHash: tokenHash(refreshToken),
      accessExpiresAt,
      expiresAt,
      ...(dto.installationId ? { deviceId: dto.installationId } : {}),
    });
    return {
      user: publicUser(user),
      accessToken,
      refreshToken,
      accessExpiresAt,
      expiresAt,
      ...(kickedOther
        ? {
            sessionNotice:
              'Batas perangkat paket tercapai. Perangkat yang paling lama tidak aktif dikeluarkan dari sesi.',
          }
        : {}),
    };
  }

  async authenticate(authorization?: string): Promise<AuthPrincipal> {
    const match =
      typeof authorization === 'string'
        ? /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization)
        : null;
    if (!match)
      throw new UnauthorizedException('Silakan masuk terlebih dahulu.');
    await this.repository.assertIndexes();
    const session = await this.repository.findSession(
      tokenHash(match[1]!),
      new Date(),
    );
    if (!session)
      throw new UnauthorizedException('Sesi berakhir. Silakan masuk kembali.');
    const user = await this.repository.findUser({
      _id: session.userId,
      status: 'active',
    });
    if (!user)
      throw new UnauthorizedException(
        'Sesi akun tidak valid. Silakan masuk kembali.',
      );
    return { sessionId: session._id, user: publicUser(user) };
  }

  async refresh(refreshToken: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(refreshToken))
      throw new UnauthorizedException('Sesi tidak valid.');
    await this.repository.assertIndexes();
    const now = new Date();
    const accessToken = token(),
      nextRefreshToken = token();
    const accessExpiresAt = new Date(now.getTime() + ACCESS_TTL_MS);
    const session = await this.repository.rotateSession(
      tokenHash(refreshToken),
      now,
      {
        accessHash: tokenHash(accessToken),
        refreshHash: tokenHash(nextRefreshToken),
        accessExpiresAt,
      },
    );
    if (!session)
      throw new UnauthorizedException('Sesi berakhir. Silakan masuk kembali.');
    const user = await this.repository.findUser({
      _id: session.userId,
      status: 'active',
    });
    if (!user) {
      await this.repository.revoke(session._id, now);
      throw new UnauthorizedException('Sesi akun tidak valid.');
    }
    return {
      user: publicUser(user),
      accessToken,
      refreshToken: nextRefreshToken,
      accessExpiresAt: new Date(
        Math.min(accessExpiresAt.getTime(), session.expiresAt.getTime()),
      ),
      expiresAt: session.expiresAt,
    };
  }

  async logout(refreshToken: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(refreshToken))
      throw new UnauthorizedException('Sesi tidak valid.');
    await this.repository.revokeRefresh(tokenHash(refreshToken), new Date());
  }
}
