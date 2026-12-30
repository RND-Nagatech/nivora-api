import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { AuthRepository } from './auth.repository.js';
import { PasswordService } from './password.service.js';
import { ResetRepository } from './reset.repository.js';
import { ResendMailService } from './resend-mail.service.js';
import type {
  ForgotPasswordDto,
  ResetPasswordDto,
  VerifyResetOtpDto,
} from './reset.dto.js';
const hash = (x: string) => createHash('sha256').update(x).digest('hex');
const email = (x: string) => x.trim().toLowerCase();
const otpHash = (salt: string, otp: string) => hash(salt + ':' + otp);

@Injectable()
export class ResetService {
  constructor(
    private readonly auth: AuthRepository,
    private readonly resets: ResetRepository,
    private readonly passwords: PasswordService,
    private readonly mail: ResendMailService,
    private readonly config: ConfigService,
  ) {}
  async forgot(dto: ForgotPasswordDto) {
    const otpExpiresInSeconds =
      this.config.get<number>('PASSWORD_RESET_OTP_TTL_MINUTES', 5) * 60;
    const resendAfterSeconds = this.config.get<number>(
      'PASSWORD_RESET_RESEND_COOLDOWN_SECONDS',
      60,
    );
    const normalized = email(dto.email);
    await this.auth.assertIndexes();
    await this.resets.assertIndexes();
    const user = await this.auth.findUser({
      email: normalized,
      status: 'active',
    });
    if (!user)
      throw new NotFoundException({
        code: 'EMAIL_NOT_REGISTERED',
        message: 'Maaf, email belum terdaftar.',
      });
    const otp = String(randomInt(0, 1000000)).padStart(6, '0');
    const salt = randomBytes(16).toString('hex'),
      value = otpHash(salt, otp);
    const emailHash = hash(normalized);
    await this.resets.issue({
      emailHash,
      userId: user._id,
      otpHash: value,
      otpSalt: salt,
      now: new Date(),
      otpExpiresInSeconds,
      resendAfterSeconds,
    });
    try {
      await this.mail.send(normalized, otp, otpExpiresInSeconds);
    } catch (error) {
      try {
        await this.resets.revokeUndelivered(emailHash, value);
      } catch {
        // Preserve the delivery failure; stale OTP expires automatically.
      }
      throw error;
    }
    return { accepted: true, otpExpiresInSeconds, resendAfterSeconds };
  }
  async verify(dto: VerifyResetOtpDto) {
    const emailHash = hash(email(dto.email)),
      now = new Date();
    await this.resets.assertIndexes();
    const challenge = await this.resets.challenge(emailHash);
    if (
      !challenge ||
      typeof challenge.otpHash !== 'string' ||
      typeof challenge.otpSalt !== 'string' ||
      !(challenge.otpExpiresAt instanceof Date) ||
      challenge.otpExpiresAt <= now ||
      Number(challenge.attempts) >= 5
    )
      throw new UnauthorizedException('Kode OTP kedaluwarsa. Minta kode baru.');
    const expected = Buffer.from(challenge.otpHash, 'hex'),
      actual = Buffer.from(
        otpHash(challenge.otpSalt as string, dto.otp),
        'hex',
      );
    if (expected.length !== 32 || !timingSafeEqual(expected, actual)) {
      await this.resets.wrongOtp(emailHash, now);
      throw new UnauthorizedException('Kode OTP tidak sesuai.');
    }
    const resetToken = randomBytes(32).toString('base64url');
    const verified = await this.resets.verify(
      emailHash,
      challenge.otpHash,
      now,
      hash(resetToken),
      challenge.cooldownUntil instanceof Date ? challenge.cooldownUntil : now,
    );
    if (!verified)
      throw new UnauthorizedException('Kode OTP kedaluwarsa. Minta kode baru.');
    return { resetToken, expiresInSeconds: 600 };
  }
  async reset(dto: ResetPasswordDto) {
    if (dto.newPassword !== dto.passwordConfirmation)
      throw new BadRequestException('Konfirmasi password tidak sesuai.');
    if (!/^[A-Za-z0-9_-]{43}$/.test(dto.resetToken))
      throw new UnauthorizedException('Token reset tidak valid.');
    const resetTokenHash = hash(dto.resetToken);
    const currentPasswordHash = await this.resets.currentPasswordHash(
      resetTokenHash,
      new Date(),
    );
    if (await this.passwords.verify(dto.newPassword, currentPasswordHash))
      throw new ConflictException({
        code: 'PASSWORD_REUSED',
        message: 'Password baru tidak boleh sama dengan password sebelumnya.',
      });
    const passwordHash = await this.passwords.hash(dto.newPassword);
    await this.resets.complete(
      resetTokenHash,
      passwordHash,
      currentPasswordHash,
      new Date(),
    );
    return { message: 'Password berhasil diperbarui. Silakan masuk.' };
  }
}
