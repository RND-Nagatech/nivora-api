import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { reportPeriod } from '../reports/analytics.service.js';
import { StorePaymentsRepository } from './store-payments.repository.js';
import type {
  RecordStorePaymentDto,
  StorePaymentListDto,
} from './store-payments.dto.js';

@Injectable()
export class StorePaymentsService {
  constructor(private readonly repository: StorePaymentsRepository) {}
  async list(userId: string, query: StorePaymentListDto) {
    const workspace = await this.repository.workspace(userId);
    if (!workspace)
      return { items: [], total: 0, outstanding: 0, page: query.page };
    return this.repository.list(
      workspace.id,
      query,
      query.month ? reportPeriod(query.month, workspace.timezone) : undefined,
    );
  }
  async detail(userId: string, id: string) {
    const workspace = await this.repository.workspace(userId);
    const result =
      workspace && (await this.repository.detail(workspace.id, id));
    if (!result) throw new NotFoundException('Tagihan tidak ditemukan.');
    return result;
  }
  async record(userId: string, input: RecordStorePaymentDto, key?: string) {
    if (!key || !/^[A-Za-z0-9_.:-]{16,128}$/.test(key))
      throw new BadRequestException('Kunci pembayaran tidak valid.');
    const workspace = await this.repository.workspace(userId);
    if (!workspace)
      throw new NotFoundException('Profil usaha tidak ditemukan.');
    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
    if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now())
      throw new BadRequestException(
        'Tanggal pembayaran tidak valid atau berada di masa depan.',
      );
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          settlementId: input.settlementId,
          amount: input.amount,
          method: input.method,
          reference: input.reference?.trim() || null,
          paidAt: input.paidAt ? paidAt.toISOString() : null,
        }),
      )
      .digest('hex');
    try {
      return await this.repository.record(
        workspace.id,
        userId,
        input,
        key,
        hash,
        paidAt,
      );
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'SETTLEMENT_UNAVAILABLE')
          throw new NotFoundException(
            'Tagihan tidak tersedia atau sudah lunas.',
          );
        if (error.message === 'PAYMENT_EXCEEDS_BALANCE')
          throw new ConflictException({
            code: error.message,
            message: 'Nominal melebihi sisa tagihan. Muat ulang tagihan.',
          });
        if (
          error.message === 'SETTLEMENT_CHANGED' ||
          error.message === 'IDEMPOTENCY_CONFLICT'
        )
          throw new ConflictException({
            code: error.message,
            message:
              'Tagihan berubah atau kunci pembayaran sudah digunakan. Muat ulang tagihan.',
          });
      }
      throw error;
    }
  }
}
