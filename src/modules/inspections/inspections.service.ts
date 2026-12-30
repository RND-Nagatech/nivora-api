import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { InspectionsRepository } from './inspections.repository.js';
import type {
  CreateInspectionDto,
  InspectionListDto,
  ReceiveInspectionReturnDto,
} from './inspections.dto.js';
import { businessToday } from './inspections.rules.js';

@Injectable()
export class InspectionsService {
  constructor(private readonly repository: InspectionsRepository) {}
  private translate(error: unknown): never {
    const code = error instanceof Error ? error.message : '';
    const messages: Record<string, string> = {
      BATCH_CHANGED: 'Saldo batch berubah. Muat ulang sebelum melanjutkan.',
      IDEMPOTENCY_CONFLICT:
        'Kunci transaksi sudah digunakan. Muat ulang hasil transaksi sebelum membuat pengecekan baru.',
      INVALID_ALLOCATION:
        'Jumlah terjual, tetap di toko, kembali, dimusnahkan, dan selisih harus sama dengan saldo batch.',
      DESTRUCTION_REASON_REQUIRED: 'Isi alasan pemusnahan barang.',
      VARIANCE_REASON_REQUIRED: 'Isi catatan untuk selisih barang.',
      AMOUNT_OVERFLOW: 'Nominal transaksi melebihi batas yang didukung.',
      INVALID_BATCH:
        'Data batch belum lengkap. Periksa harga dan tanggal produk.',
      RETURN_NOT_SELLABLE:
        'Barang sudah kedaluwarsa, produk diarsipkan, atau tanggal master berubah. Barang tidak dapat masuk stok layak jual.',
      RETURN_ALREADY_RECEIVED:
        'Penerimaan sudah dicatat dengan penanganan lain.',
    };
    if (code === 'INSPECTION_INDEXES_REQUIRED')
      throw new ServiceUnavailableException({
        code,
        message: 'Pengecekan belum siap digunakan. Hubungi pengelola aplikasi.',
      });
    if (code === 'STORE_NOT_FOUND' || code === 'RETURN_NOT_FOUND')
      throw new NotFoundException({
        code,
        message: 'Data toko atau barang kembali tidak ditemukan.',
      });
    if (messages[code]) {
      if (
        [
          'BATCH_CHANGED',
          'IDEMPOTENCY_CONFLICT',
          'RETURN_ALREADY_RECEIVED',
          'RETURN_NOT_SELLABLE',
        ].includes(code)
      )
        throw new ConflictException({ code, message: messages[code] });
      throw new BadRequestException({ code, message: messages[code] });
    }
    throw error;
  }
  async list(
    userId: string,
    kind: 'stores' | 'batches' | 'returns',
    query: InspectionListDto,
  ) {
    const ws = await this.repository.workspace(userId);
    const today = businessToday(ws?.timezone ?? 'Asia/Jakarta');
    const empty = {
      workspaceReady: !!ws,
      items: [],
      total: 0,
      page: query.page,
      limit: query.limit,
      today,
    };
    if (!ws) return empty;
    const result = await this.repository[kind](ws.id, query, today);
    return { ...empty, ...result };
  }
  async batch(userId: string, id: string) {
    const ws = await this.repository.workspace(userId);
    const today = businessToday(ws?.timezone ?? 'Asia/Jakarta');
    const row = ws ? await this.repository.batch(ws.id, id, today) : null;
    if (!row)
      throw new NotFoundException({
        code: 'BATCH_NOT_FOUND',
        message: 'Batch sudah selesai atau tidak ditemukan. Muat ulang daftar.',
      });
    return { ...row, today };
  }
  async history(userId: string, query: InspectionListDto) {
    const ws = await this.repository.workspace(userId);
    const empty = {
      workspaceReady: !!ws,
      items: [],
      total: 0,
      page: query.page,
      limit: query.limit,
    };
    if (!ws) return empty;
    const result = await this.repository.history(ws.id, {
      page: query.page,
      limit: query.limit,
      search: query.search?.trim() ?? '',
    });
    return { ...empty, ...result };
  }
  async receipt(userId: string, inspectionId: string) {
    const ws = await this.repository.workspace(userId);
    if (!ws)
      throw new ConflictException({
        code: 'WORKSPACE_REQUIRED',
        message: 'Siapkan profil usaha terlebih dahulu.',
      });
    const receipt = await this.repository.receipt(ws.id, inspectionId);
    if (!receipt) throw new NotFoundException('Pengecekan tidak ditemukan.');
    return receipt;
  }
  async create(userId: string, input: CreateInspectionDto, key?: string) {
    if (!key || !/^[A-Za-z0-9_.:-]{8,128}$/.test(key))
      throw new BadRequestException(
        'Idempotency-Key wajib diisi dengan format yang valid.',
      );
    if (new Set(input.items.map((i) => i.batchId)).size !== input.items.length)
      throw new BadRequestException(
        'Batch tidak boleh diulang dalam satu pengecekan.',
      );
    const ws = await this.repository.workspace(userId);
    if (!ws)
      throw new ConflictException({
        code: 'WORKSPACE_REQUIRED',
        message: 'Siapkan profil usaha terlebih dahulu.',
      });
    const canonical = {
      storeId: input.storeId,
      items: input.items
        .map((i) => ({
          batchId: i.batchId,
          version: i.version,
          sold: i.sold,
          remaining: i.remaining,
          returned: i.returned,
          destroyed: i.destroyed,
          variance: i.variance,
          destructionReason: i.destructionReason?.trim() ?? '',
          notes: i.notes?.trim() ?? '',
        }))
        .sort((a, b) => a.batchId.localeCompare(b.batchId)),
    };
    const hash = createHash('sha256')
      .update(JSON.stringify(canonical))
      .digest('hex');
    try {
      await this.repository.assertIndexes();
      return await this.repository.create(ws.id, userId, input, key, hash);
    } catch (error) {
      this.translate(error);
    }
  }
  async receive(userId: string, id: string, input: ReceiveInspectionReturnDto) {
    const ws = await this.repository.workspace(userId);
    if (!ws) throw new NotFoundException('Profil usaha tidak ditemukan.');
    try {
      await this.repository.assertIndexes();
      return await this.repository.receive(
        ws.id,
        ws.timezone,
        userId,
        id,
        input,
      );
    } catch (error) {
      this.translate(error);
    }
  }
}
