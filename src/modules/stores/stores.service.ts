import { randomUUID } from 'node:crypto';
import {
  mediaMaxSizeBytes,
  mediaMaxSizeMb,
} from '../../config/environment.js';
import { ProductMediaService } from '../../integrations/firebase/product-media.service.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StoresRepository } from './stores.repository.js';
import type { StoreInputDto, StoreUpdateDto } from './stores.dto.js';

@Injectable()
export class StoresService {
  constructor(
    private readonly repository: StoresRepository,
    private readonly media: ProductMediaService,
  ) {}
  private async workspace(userId: string) {
    const workspaceId = await this.repository.workspace(userId);
    if (!workspaceId)
      throw new ConflictException('Siapkan nama usaha terlebih dahulu.');
    return workspaceId;
  }
  private validate(input: StoreUpdateDto) {
    const data: Record<string, string> = {};
    for (const field of [
      'name',
      'picName',
      'phone',
      'addressText',
      'mapsUrl',
      'notes',
    ] as const) {
      const value = input[field];
      if (value !== undefined) data[field] = value.trim();
    }
    if (input.name !== undefined && !data.name)
      throw new BadRequestException('Nama toko wajib diisi.');
    if (data.mapsUrl) {
      let url: URL;
      try {
        url = new URL(data.mapsUrl);
      } catch {
        throw new BadRequestException('URL peta tidak valid.');
      }
      if (url.protocol !== 'https:' || url.username || url.password)
        throw new BadRequestException('URL peta harus HTTPS.');
    }
    return data;
  }
  async list(userId: string, status = 'active', search = '') {
    if (!['active', 'archived'].includes(status) || search.length > 100)
      throw new BadRequestException('Filter toko tidak valid.');
    const workspaceId = await this.repository.workspace(userId);
    return {
      items: workspaceId
        ? await this.repository.list(workspaceId, status, search.trim())
        : [],
    };
  }
  async get(userId: string, storeId: string) {
    const row = await this.repository.find(
      await this.workspace(userId),
      storeId,
    );
    if (!row) throw new NotFoundException('Toko tidak ditemukan.');
    return row;
  }
  async create(userId: string, dto: StoreInputDto) {
    const data = this.validate(dto);
    if (!data.name) throw new BadRequestException('Nama toko wajib diisi.');
    return this.repository.create(await this.workspace(userId), data);
  }
  async update(userId: string, storeId: string, dto: StoreUpdateDto) {
    const row = await this.repository.update(
      await this.workspace(userId),
      storeId,
      this.validate(dto),
    );
    if (!row) throw new NotFoundException('Toko aktif tidak ditemukan.');
    return row;
  }
  async uploadPhoto(
    userId: string,
    storeId: string,
    file?: { buffer: Buffer; size: number; mimetype: string },
  ) {
    const workspaceId = await this.workspace(userId);
    const current = await this.repository.find(workspaceId, storeId);
    if (!current || current.status !== 'active')
      throw new NotFoundException('Toko aktif tidak ditemukan.');
    if (!file || file.size < 1 || file.size > mediaMaxSizeBytes())
      throw new BadRequestException(
        `Foto wajib berupa JPG/PNG maksimal ${mediaMaxSizeMb()} MB.`,
      );
    const png =
      file.mimetype === 'image/png' &&
      file.buffer
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg =
      file.mimetype === 'image/jpeg' &&
      file.buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    if (!png && !jpeg)
      throw new BadRequestException(
        'Foto wajib berupa JPG atau PNG yang valid.',
      );
    const filename = `${randomUUID()}.${png ? 'png' : 'jpg'}`;
    await this.media.save(workspaceId, filename, file.buffer, 'stores');
    let updated;
    try {
      updated = await this.repository.replacePhoto(
        workspaceId,
        storeId,
        current.imageUrl,
        filename,
      );
      if (!updated)
        throw new ConflictException(
          'Foto toko berubah. Muat ulang lalu coba lagi.',
        );
    } catch (error) {
      await this.media
        .remove(workspaceId, filename, 'stores')
        .catch(() => undefined);
      throw error;
    }
    if (
      typeof current.imageUrl === 'string' &&
      /^[0-9a-f-]{36}\.(png|jpg)$/.test(current.imageUrl)
    )
      await this.media
        .remove(workspaceId, current.imageUrl, 'stores')
        .catch(() => undefined);
    return updated;
  }

  async photo(userId: string, storeId: string) {
    const workspaceId = await this.workspace(userId);
    const store = await this.repository.find(workspaceId, storeId);
    if (
      !store ||
      typeof store.imageUrl !== 'string' ||
      !/^[0-9a-f-]{36}\.(png|jpg)$/.test(store.imageUrl)
    )
      throw new NotFoundException('Foto toko tidak ditemukan.');
    return {
      contentType: store.imageUrl.endsWith('.png') ? 'image/png' : 'image/jpeg',
      bytes: await this.media.read(workspaceId, store.imageUrl, 'stores'),
    };
  }

  async removePhoto(userId: string, storeId: string) {
    const workspaceId = await this.workspace(userId);
    const current = await this.repository.find(workspaceId, storeId);
    if (!current || current.status !== 'active')
      throw new NotFoundException('Toko aktif tidak ditemukan.');
    if (!current.imageUrl) return current;
    const updated = await this.repository.replacePhoto(
      workspaceId,
      storeId,
      current.imageUrl,
      null,
    );
    if (!updated)
      throw new ConflictException(
        'Foto toko berubah. Muat ulang lalu coba lagi.',
      );
    if (
      typeof current.imageUrl === 'string' &&
      /^[0-9a-f-]{36}\.(png|jpg)$/.test(current.imageUrl)
    )
      await this.media
        .remove(workspaceId, current.imageUrl, 'stores')
        .catch(() => undefined);
    return updated;
  }
  async archive(userId: string, storeId: string) {
    const row = await this.repository.update(
      await this.workspace(userId),
      storeId,
      { status: 'archived' },
    );
    if (!row) throw new NotFoundException('Toko aktif tidak ditemukan.');
    return row;
  }
}
