import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { API_SERVICE } from '../common/api.js';
@Injectable()
export class HealthService {
  private readyUntil = 0;
  constructor(@InjectConnection() private readonly connection: Connection) {}
  live() {
    return {
      status: 'ok',
      service: API_SERVICE,
      checkedAt: new Date().toISOString(),
    };
  }
  async ready() {
    if (this.connection.readyState !== 1 || !this.connection.db) {
      this.readyUntil = 0;
      throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' });
    }
    if (Date.now() >= this.readyUntil) {
      try {
        await this.connection.db.admin().ping({ timeoutMS: 1500 });
        this.readyUntil = Date.now() + 5000;
      } catch {
        this.readyUntil = 0;
        throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' });
      }
    }
    return { ...this.live(), database: 'connected' };
  }
}
