import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class ResendMailService {
  private readonly logger = new Logger(ResendMailService.name);
  constructor(private readonly config: ConfigService) {}
  async send(to: string, otp: string, expiresInSeconds: number): Promise<void> {
    const key = this.config.get<string>('RESEND_API_KEY');
    const from = this.config.get<string>('RESEND_FROM_EMAIL');
    if (!key || !from)
      throw new ServiceUnavailableException(
        'Pengiriman email belum dikonfigurasi.',
      );
    const mode = this.config.get<string>('NODE_ENV');
    const recipient =
      mode === 'production'
        ? to
        : this.config.get<string>('RESEND_TEST_RECIPIENT') || to;
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          from,
          to: [recipient],
          subject: 'Kode reset password NIVORA',
          text: `Kode OTP NIVORA: ${otp}. Berlaku ${Math.ceil(expiresInSeconds / 60)} menit. Abaikan jika bukan Anda yang meminta.`,
        }),
        signal: AbortSignal.timeout(10000),
      });
      const body = (await response.json().catch(() => null)) as {
        id?: unknown;
      } | null;
      if (!response.ok || typeof body?.id !== 'string') {
        this.logger.warn(
          `Resend gagal mengirim OTP (status=${response.status}).`,
        );
        throw new ServiceUnavailableException(
          'Kode OTP belum dapat dikirim. Coba lagi.',
        );
      }
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.warn('Koneksi Resend gagal saat mengirim OTP.');
      throw new ServiceUnavailableException(
        'Kode OTP belum dapat dikirim. Coba lagi.',
      );
    }
  }
}
