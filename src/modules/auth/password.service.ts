import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(pbkdf2);
const iterations = 600_000;
const dummy = `pbkdf2-sha256$${iterations}$${'00'.repeat(16)}$${'00'.repeat(32)}`;

@Injectable()
export class PasswordService {
  private active = 0;
  private async key(password: string, salt: Buffer): Promise<Buffer> {
    if (this.active >= 4)
      throw new ServiceUnavailableException('Autentikasi sedang sibuk.');
    this.active++;
    try {
      return await derive(password, salt, iterations, 32, 'sha256');
    } finally {
      this.active--;
    }
  }
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await this.key(password, salt);
    return `pbkdf2-sha256$${iterations}$${salt.toString('hex')}$${key.toString('hex')}`;
  }
  async verify(password: string, encoded?: string): Promise<boolean> {
    const valid =
      typeof encoded === 'string' &&
      /^pbkdf2-sha256\$600000\$[a-f0-9]{32}\$[a-f0-9]{64}$/.test(encoded);
    const parts = (valid ? encoded! : dummy).split('$');
    const key = await this.key(password, Buffer.from(parts[2]!, 'hex'));
    return timingSafeEqual(key, Buffer.from(parts[3]!, 'hex')) && valid;
  }
}
