import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { physicalField as f } from '../../database/persistence/document-mapper.js';
import {
  ConsignmentOptionsDto,
  CreateConsignmentDto,
  ListConsignmentsDto,
  UpdateConsignmentDraftDto,
  VoidConsignmentDto,
} from './consignments.dto.js';
import { ConsignmentsRepository } from './consignments.repository.js';

@Injectable()
export class ConsignmentsService {
  constructor(private readonly repository: ConsignmentsRepository) {}

  private async workspace(userId: string) {
    const workspace = await this.repository.workspaceForOwner(userId);
    if (!workspace)
      throw new ConflictException({
        code: 'WORKSPACE_REQUIRED',
        message: 'Siapkan nama usaha terlebih dahulu.',
      });
    return workspace;
  }

  async list(userId: string, dto: ListConsignmentsDto) {
    const workspace = await this.repository.workspaceForOwner(userId);
    if (!workspace)
      return {
        workspaceReady: false,
        items: [],
        total: 0,
        page: dto.page ?? 1,
        limit: dto.limit ?? 20,
        summary: { totalConsignments: 0, totalQty: 0, totalValue: 0 },
      };
    const fromDate = dto.fromDate ? new Date(dto.fromDate) : undefined;
    const toDate = dto.toDate ? new Date(dto.toDate) : undefined;
    if (
      (fromDate && Number.isNaN(fromDate.getTime())) ||
      (toDate && Number.isNaN(toDate.getTime())) ||
      (fromDate && toDate && fromDate > toDate)
    )
      throw new BadRequestException('Rentang periode penitipan tidak valid.');
    if (fromDate) fromDate.setUTCHours(0, 0, 0, 0);
    if (toDate) {
      toDate.setUTCHours(0, 0, 0, 0);
      toDate.setUTCDate(toDate.getUTCDate() + 1);
    }
    return this.repository.list(workspace._id, {
      status: dto.status ?? 'all',
      storeIds: [
        ...new Set([
          ...(dto.storeIds ?? []),
          ...(dto.storeId ? [dto.storeId] : []),
        ]),
      ],
      productIds: [
        ...new Set([
          ...(dto.productIds ?? []),
          ...(dto.productId ? [dto.productId] : []),
        ]),
      ],
      search: dto.search?.trim(),
      fromDate,
      toDate,
      page: dto.page ?? 1,
      limit: dto.limit ?? 20,
    });
  }

  async options(userId: string, dto: ConsignmentOptionsDto = {}) {
    const workspace = await this.repository.workspaceForOwner(userId);
    if (!workspace) return { stores: [], products: [] };
    const asOf = dto.asOf ? new Date(dto.asOf) : new Date();
    if (Number.isNaN(asOf.getTime()))
      throw new BadRequestException('Tanggal penitipan tidak valid.');
    return this.repository.options(workspace._id, dto.storeId, asOf);
  }

  async create(
    userId: string,
    dto: CreateConsignmentDto,
    idempotencyKey?: string,
  ) {
    const workspace = await this.workspace(userId);
    await this.assertIndexesReady();
    this.assertIdempotencyKey(idempotencyKey);
    if (!dto.items?.length)
      throw new BadRequestException('Minimal satu produk wajib ditambahkan.');

    const consignmentDate = new Date(dto.consignmentDate);
    if (Number.isNaN(consignmentDate.getTime()))
      throw new BadRequestException('Tanggal penitipan tidak valid.');

    const preparedItems = await this.prepareItems(workspace, dto);

    try {
      const consignment = await this.repository.create(workspace._id, userId, {
        creationKey: idempotencyKey!,
        creationRequestHash: this.requestHash(dto),
        storeId: dto.storeId,
        consignmentDate,
        notes: dto.notes?.trim() || undefined,
        items: preparedItems,
      });

      if (dto.mode === 'confirmed') {
        if (!consignment)
          throw new NotFoundException('Penitipan tidak ditemukan.');
        const consignmentId = String(consignment._id);
        const operationKey = `consignment.confirm:${consignmentId}:${idempotencyKey}`;
        return await this.repository.confirm(
          workspace._id,
          userId,
          consignmentId,
          operationKey,
        );
      }
      return consignment;
    } catch (error) {
      if (error instanceof Error && error.message === 'IDEMPOTENCY_CONFLICT')
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Kunci operasi pernah digunakan untuk data berbeda.',
        });
      if (error instanceof Error && error.message === 'STORE_NOT_FOUND')
        throw new NotFoundException('Toko tidak ditemukan.');
      if (
        error instanceof Error &&
        error.message === 'INSUFFICIENT_OWNER_STOCK'
      )
        throw new ConflictException({
          code: 'INSUFFICIENT_OWNER_STOCK',
          message: 'Stok owner tidak mencukupi untuk penitipan ini.',
        });
      throw error;
    }
  }

  async get(userId: string, consignmentId: string) {
    const workspace = await this.workspace(userId);
    const consignment = await this.repository.get(workspace._id, consignmentId);
    if (!consignment) throw new NotFoundException('Penitipan tidak ditemukan.');
    return consignment;
  }

  async receipt(userId: string, consignmentId: string) {
    const workspace = await this.workspace(userId);
    const consignment = await this.repository.get(workspace._id, consignmentId);
    if (!consignment) throw new NotFoundException('Penitipan tidak ditemukan.');
    if (consignment.status !== 'confirmed')
      throw new ConflictException(
        'Bukti hanya tersedia untuk penitipan yang dikonfirmasi.',
      );
    const profile = workspace.receiptProfile;
    const items = consignment.items as Record<string, unknown>[];
    return {
      ...consignment,
      logoImage: workspace.logoImage ?? null,
      // Identitas struk mengikuti pengaturan struk terkini agar perubahan
      // tersimpan langsung tampil pada pratinjau/PDF. Snapshot identitas lama
      // hanya menjadi fallback untuk data yang dibuat sebelum profil tersedia.
      businessName:
        profile?.displayName ||
        consignment.receiptNameSnapshot ||
        workspace.businessName,
      receiptPhone: profile
        ? (profile.phone ?? null)
        : (consignment.receiptPhoneSnapshot ?? null),
      receiptAddress: profile
        ? (profile.address ?? null)
        : (consignment.receiptAddressSnapshot ?? null),
      receiptFooter: profile
        ? (profile.footerText ?? null)
        : (consignment.receiptFooterSnapshot ?? null),
      documentNo: consignment.documentNo,
      storeName: consignment.storeNameSnapshot,
      consignmentDate: consignment.consignmentDate,
      notes: consignment.notes ?? null,
      items,
      totalValue: items.reduce(
        (sum, item) =>
          sum + Number(item.qtyPlaced) * Number(item.unitPriceSnapshot),
        0,
      ),
    };
  }

  async voidConsignment(
    userId: string,
    consignmentId: string,
    dto: VoidConsignmentDto,
  ) {
    const workspace = await this.workspace(userId);
    const reason = dto.reason?.trim();
    if (!reason)
      throw new BadRequestException('Alasan pembatalan wajib diisi.');
    await this.assertIndexesReady();
    try {
      const result = await this.repository.voidConsignment(
        workspace._id,
        userId,
        consignmentId,
        reason,
        dto.notes?.trim() || undefined,
      );
      if (!result) throw new NotFoundException('Penitipan tidak ditemukan.');
      return result;
    } catch (error) {
      if (error instanceof Error && error.message === 'CONSIGNMENT_NOT_FOUND')
        throw new NotFoundException('Penitipan tidak ditemukan.');
      if (
        error instanceof Error &&
        error.message === 'CONSIGNMENT_ALREADY_USED'
      )
        throw new ConflictException({
          code: 'CONSIGNMENT_ALREADY_USED',
          message:
            'Penitipan sudah dipakai dalam pengecekan atau saldo batch berubah. Pembatalan otomatis tidak tersedia.',
        });
      if (
        error instanceof Error &&
        error.message === 'CONSIGNMENT_CONCURRENT_CHANGE'
      )
        throw new ConflictException(
          'Penitipan berubah. Muat ulang lalu coba lagi.',
        );
      if (error instanceof Error && error.message === 'PRODUCT_NOT_FOUND')
        throw new ConflictException(
          'Produk asal tidak ditemukan. Pembatalan stok tidak dapat diproses.',
        );
      if (
        error instanceof Error &&
        error.message === 'CONSIGNMENT_LEDGER_MISSING'
      )
        throw new ConflictException(
          'Riwayat stok asal belum lengkap. Pembatalan tidak dapat diproses.',
        );
      throw error;
    }
  }

  async updateDraft(
    userId: string,
    consignmentId: string,
    dto: UpdateConsignmentDraftDto,
  ) {
    const workspace = await this.workspace(userId);
    const draft = await this.repository.findDraft(workspace._id, consignmentId);
    if (!draft) throw new NotFoundException('Draft penitipan tidak ditemukan.');
    if (!dto.items?.length)
      throw new BadRequestException('Minimal satu produk wajib ditambahkan.');
    const replacement = await this.prepareItems(workspace, dto);
    let updated;
    try {
      updated = await this.repository.updateDraft(
        workspace._id,
        consignmentId,
        {
          storeId: dto.storeId,
          consignmentDate: new Date(dto.consignmentDate),
          notes: dto.notes?.trim() || undefined,
          items: replacement,
          expectedVersion: Number(draft[f('consignments', 'version')] ?? 0),
        },
      );
    } catch (error) {
      if (error instanceof Error && error.message === 'STORE_NOT_FOUND')
        throw new NotFoundException('Toko tidak ditemukan.');
      if (error instanceof Error && error.message === 'DRAFT_CONCURRENT_CHANGE')
        throw new ConflictException(
          'Draft berubah. Muat ulang sebelum menyimpan.',
        );
      throw error;
    }
    if (!updated)
      throw new ConflictException(
        'Draft berubah. Muat ulang sebelum menyimpan.',
      );
    return updated;
  }

  async confirm(
    userId: string,
    consignmentId: string,
    idempotencyKey?: string,
  ) {
    const workspace = await this.workspace(userId);
    await this.assertIndexesReady();
    this.assertIdempotencyKey(idempotencyKey);
    const draft = await this.repository.findDraft(workspace._id, consignmentId);
    if (!draft) {
      const existing = await this.repository.get(workspace._id, consignmentId);
      if (existing && existing.status === 'confirmed') return existing;
      throw new NotFoundException('Draft penitipan tidak ditemukan.');
    }
    try {
      const confirmed = await this.repository.confirm(
        workspace._id,
        userId,
        consignmentId,
        `consignment.confirm:${consignmentId}:${idempotencyKey}`,
      );
      if (!confirmed) throw new NotFoundException('Penitipan tidak ditemukan.');
      return confirmed;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === 'INSUFFICIENT_OWNER_STOCK'
      )
        throw new ConflictException({
          code: 'INSUFFICIENT_OWNER_STOCK',
          message: 'Stok owner tidak mencukupi untuk penitipan ini.',
        });
      throw error;
    }
  }

  private assertIdempotencyKey(key?: string): asserts key is string {
    if (!key || !/^[A-Za-z0-9_.:-]{1,128}$/.test(key))
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Kunci operasi tidak valid. Silakan coba kembali.',
      });
  }

  private async assertIndexesReady(): Promise<void> {
    try {
      await this.repository.assertOperationalIndexes();
    } catch (error) {
      if (
        error instanceof Error &&
        [
          'CONSIGNMENT_INDEXES_REQUIRED',
          'CONSIGNMENT_INDEX_CHECK_FAILED',
        ].includes(error.message)
      )
        throw new ServiceUnavailableException({
          code: error.message,
          message:
            'Data penitipan belum siap. Jalankan setup index backend terlebih dahulu.',
        });
      throw error;
    }
  }

  private requestHash(dto: CreateConsignmentDto): string {
    const canonical = {
      storeId: dto.storeId,
      consignmentDate: new Date(dto.consignmentDate).toISOString(),
      notes: dto.notes?.trim() || null,
      mode: dto.mode ?? 'draft',
      items: dto.items.map((item) => ({
        productId: item.productId,
        qty: item.qty,
        unitPrice: item.unitPrice ?? null,
        batchCode: item.batchCode?.trim() || null,
        productionDate: item.productionDate
          ? new Date(item.productionDate).toISOString()
          : null,
        shelfLifeDays: item.shelfLifeDays ?? null,
        expiryDate: item.expiryDate
          ? new Date(item.expiryDate).toISOString()
          : null,
      })),
    };
    return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  }

  private async prepareItems(
    workspace: { _id: string; businessName: string },
    dto: CreateConsignmentDto | UpdateConsignmentDraftDto,
  ) {
    const prepared: Array<{
      productId: string;
      qty: number;
      unitPrice: number;
      batchCode?: string;
      productionDate?: Date;
      shelfLifeDays?: number;
      expiryDate: Date;
      productName: string;
      unit: string;
    }> = [];
    const consignmentDate = new Date(dto.consignmentDate);
    const seen = new Set<string>();
    for (const item of dto.items) {
      if (seen.has(item.productId))
        throw new BadRequestException(
          'Satu produk hanya dapat ditambahkan satu kali.',
        );
      seen.add(item.productId);
      const product = await this.repository.collection('products').findOne({
        [f('products', 'workspaceId')]: workspace._id,
        [f('products', '_id')]: item.productId,
        [f('products', 'status')]: 'active',
      });
      if (!product) throw new NotFoundException('Produk tidak ditemukan.');
      // An explicit transaction price overrides the product's default.
      const masterPrice = product[f('products', 'baseReferencePrice')];
      const unitPrice =
        item.unitPrice ??
        (typeof masterPrice === 'number' ? masterPrice : undefined);
      if (
        unitPrice === undefined ||
        !Number.isSafeInteger(unitPrice) ||
        unitPrice < 1
      )
        throw new BadRequestException(
          `Harga titip ${String(product[f('products', 'name')])} belum tersedia. Isi harga transaksi terlebih dahulu.`,
        );
      // Product dates are authoritative. Client-supplied dates cannot change a batch.
      const rawProduction = product[f('products', 'productionDate')];
      const rawExpiry = product[f('products', 'expiryDate')];
      if (
        !(rawProduction instanceof Date) ||
        !(rawExpiry instanceof Date) ||
        Number.isNaN(rawProduction.getTime()) ||
        Number.isNaN(rawExpiry.getTime())
      ) {
        throw new BadRequestException(
          `Lengkapi tanggal produksi dan kedaluwarsa pada produk ${String(product[f('products', 'name')])} terlebih dahulu.`,
        );
      }
      const productionDate = new Date(rawProduction);
      const expiryDate = new Date(rawExpiry);
      const shelfLifeDays = Math.round(
        (expiryDate.getTime() - productionDate.getTime()) / 86400000,
      );
      if (
        shelfLifeDays < 1 ||
        productionDate > consignmentDate ||
        expiryDate < consignmentDate
      ) {
        throw new BadRequestException(
          'Tanggal penitipan harus berada di antara tanggal produksi dan kedaluwarsa produk.',
        );
      }
      prepared.push({
        productId: item.productId,
        qty: item.qty,
        unitPrice,
        batchCode: item.batchCode?.trim() || undefined,
        productionDate,
        shelfLifeDays,
        expiryDate,
        productName: String(product[f('products', 'name')]),
        unit: String(product[f('products', 'unit')]),
      });
    }
    return prepared;
  }
}
