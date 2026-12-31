import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  mediaMaxSizeBytes,
  mediaMaxSizeMb,
} from '../../config/environment.js';
import { ProductMediaService } from '../../integrations/firebase/product-media.service.js';
import {
  CreateProductDto,
  CreateWorkspaceDto,
  UpdateWorkspaceDto,
  UpdateReceiptProfileDto,
  UpdateProductDto,
} from './products.dto.js';
import { ProductsRepository } from './products.repository.js';

const clean = (value: string) => value.trim();

function productDates(production?: string, expiry?: string) {
  if (!production || !expiry)
    throw new BadRequestException(
      'Tanggal produksi dan kedaluwarsa wajib diisi bersama.',
    );
  const parse = (value: string) => {
    const date = new Date(value + 'T00:00:00.000Z');
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    )
      throw new BadRequestException('Tanggal produk tidak valid.');
    return date;
  };
  const productionDate = parse(production);
  const expiryDate = parse(expiry);
  const defaultShelfLifeDays =
    (expiryDate.getTime() - productionDate.getTime()) / 86400000;
  if (defaultShelfLifeDays < 3)
    throw new BadRequestException(
      'Tanggal kedaluwarsa minimal 3 hari setelah tanggal produksi.',
    );
  return { productionDate, expiryDate, defaultShelfLifeDays };
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly repository: ProductsRepository,
    private readonly media: ProductMediaService,
  ) {}

  private async workspace(userId: string) {
    const workspace = await this.repository.workspaceForOwner(userId);
    if (!workspace)
      throw new ConflictException({
        code: 'WORKSPACE_REQUIRED',
        message: 'Siapkan nama usaha terlebih dahulu.',
      });
    return workspace;
  }

  async currentWorkspace(userId: string) {
    return {
      workspace: await this.repository.workspaceForOwner(userId),
      mediaMaxSizeMb: mediaMaxSizeMb(),
    };
  }

  async updateWorkspace(userId: string, dto: UpdateWorkspaceDto) {
    const businessName = clean(dto.businessName);
    if (!businessName) throw new BadRequestException('Nama usaha wajib diisi.');
    const current = await this.workspace(userId);
    const updated = await this.repository.updateWorkspace(userId, current._id, {
      businessName,
      businessType: dto.businessType?.trim() ?? '',
      address: dto.address?.trim() ?? '',
    });
    if (!updated) throw new NotFoundException('Usaha tidak ditemukan.');
    return { workspace: updated };
  }

  async updateReceiptProfile(userId: string, dto: UpdateReceiptProfileDto) {
    const displayName = clean(dto.displayName);
    if (!displayName) throw new BadRequestException('Nama struk wajib diisi.');
    const current = await this.workspace(userId);
    const updated = await this.repository.updateReceiptProfile(
      userId,
      current._id,
      {
        displayName,
        phone: dto.phone?.trim() ?? '',
        address: dto.address?.trim() ?? '',
        footerText: dto.footerText?.trim() ?? '',
      },
    );
    if (!updated) throw new NotFoundException('Usaha tidak ditemukan.');
    return { workspace: updated };
  }

  async createWorkspace(userId: string, dto: CreateWorkspaceDto) {
    await this.repository.assertIndexes();
    const businessName = clean(dto.businessName);
    if (!businessName) throw new BadRequestException('Nama usaha wajib diisi.');
    if (await this.repository.workspaceForOwner(userId))
      throw new ConflictException('Usaha sudah disiapkan.');
    try {
      return {
        workspace: await this.repository.createWorkspace(userId, businessName),
      };
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      )
        throw new ConflictException('Usaha sudah disiapkan.');
      throw error;
    }
  }

  async list(
    userId: string,
    query: { search?: string; status?: string; page?: string; limit?: string },
  ) {
    const workspace = await this.repository.workspaceForOwner(userId);
    if (!workspace)
      return { workspaceReady: false, items: [], total: 0, page: 1, limit: 20 };
    const search = (query.search ?? '').trim();
    const status = query.status ?? 'active';
    const page = Number(query.page ?? 1);
    const limit = Number(query.limit ?? 20);
    if (
      search.length > 100 ||
      !['active', 'archived'].includes(status) ||
      !Number.isInteger(page) ||
      page < 1 ||
      page > 100000 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50
    )
      throw new BadRequestException('Filter produk tidak valid.');
    return {
      workspaceReady: true,
      ...(await this.repository.list(
        workspace._id,
        search,
        status,
        page,
        limit,
      )),
    };
  }

  async get(userId: string, productId: string) {
    const workspace = await this.workspace(userId);
    const product = await this.repository.find(workspace._id, productId);
    if (!product) throw new NotFoundException('Produk tidak ditemukan.');
    return product;
  }

  async create(userId: string, dto: CreateProductDto) {
    await this.repository.assertIndexes();
    const workspace = await this.workspace(userId);
    const name = clean(dto.name);
    const sku = dto.sku?.trim().toUpperCase() || undefined;
    if (!name) throw new BadRequestException('Nama produk wajib diisi.');
    if (sku && (await this.repository.skuExists(workspace._id, sku)))
      throw new ConflictException('SKU sudah digunakan.');
    try {
      return await this.repository.create(workspace._id, userId, {
        ...dto,
        ...productDates(dto.productionDate, dto.expiryDate),
        name,
        sku,
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      )
        throw new ConflictException('SKU sudah digunakan.');
      throw error;
    }
  }

  async update(userId: string, productId: string, dto: UpdateProductDto) {
    const workspace = await this.workspace(userId);
    const current = await this.repository.find(workspace._id, productId);
    if (!current) throw new NotFoundException('Produk tidak ditemukan.');
    if (current.status !== 'active')
      throw new ConflictException('Produk sudah diarsipkan.');
    const changes: Record<string, unknown> = {};
    if (dto.name !== undefined) {
      const name = clean(dto.name);
      if (!name) throw new BadRequestException('Nama produk wajib diisi.');
      changes.name = name;
    }
    if (dto.sku !== undefined) {
      const sku = dto.sku.trim().toUpperCase();
      if (
        sku &&
        (await this.repository.skuExists(workspace._id, sku, productId))
      )
        throw new ConflictException('SKU sudah digunakan.');
      changes.sku = sku || null;
    }
    for (const key of ['unit', 'baseReferencePrice'] as const)
      if (dto[key] !== undefined) changes[key] = dto[key];
    if (dto.productionDate !== undefined || dto.expiryDate !== undefined)
      Object.assign(changes, productDates(dto.productionDate, dto.expiryDate));
    if (!Object.keys(changes).length)
      throw new BadRequestException('Tidak ada perubahan produk.');
    try {
      return await this.repository.update(workspace._id, productId, changes);
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      )
        throw new ConflictException('SKU sudah digunakan.');
      throw error;
    }
  }

  async archive(userId: string, productId: string) {
    const workspace = await this.workspace(userId);
    const product = await this.repository.update(workspace._id, productId, {
      status: 'archived',
    });
    if (!product) throw new NotFoundException('Produk aktif tidak ditemukan.');
    return product;
  }

  async uploadPhoto(
    userId: string,
    productId: string,
    file?: { buffer: Buffer; size: number; mimetype: string },
  ) {
    const workspace = await this.workspace(userId);
    const current = await this.repository.find(workspace._id, productId);
    if (!current || current.status !== 'active')
      throw new NotFoundException('Produk aktif tidak ditemukan.');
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
    await this.media.save(workspace._id, filename, file.buffer);
    let updated;
    try {
      updated = await this.repository.update(workspace._id, productId, {
        imageUrl: filename,
      });
      if (!updated)
        throw new NotFoundException('Produk aktif tidak ditemukan.');
    } catch (error) {
      await this.media.remove(workspace._id, filename).catch(() => undefined);
      throw error;
    }
    if (current.imageUrl && /^[0-9a-f-]{36}\.(png|jpg)$/.test(current.imageUrl))
      await this.media
        .remove(workspace._id, current.imageUrl)
        .catch(() => undefined);
    return updated;
  }

  async photo(userId: string, productId: string) {
    const product = await this.get(userId, productId);
    if (
      !product.imageUrl ||
      !/^[0-9a-f-]{36}\.(png|jpg)$/.test(product.imageUrl)
    )
      throw new NotFoundException('Foto produk tidak ditemukan.');
    const contentType = product.imageUrl.endsWith('.png')
      ? 'image/png'
      : 'image/jpeg';
    const workspace = await this.workspace(userId);
    return {
      contentType,
      bytes: await this.media.read(workspace._id, product.imageUrl),
    };
  }

  private validateImage(file?: {
    buffer: Buffer;
    size: number;
    mimetype: string;
  }) {
    if (!file || file.size < 1 || file.size > mediaMaxSizeBytes())
      throw new BadRequestException(
        `Gambar wajib berupa JPG/PNG maksimal ${mediaMaxSizeMb()} MB.`,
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
        'Gambar wajib berupa JPG atau PNG yang valid.',
      );
    return png;
  }

  async uploadLogo(
    userId: string,
    file?: { buffer: Buffer; size: number; mimetype: string },
  ) {
    const workspace = await this.workspace(userId);
    const png = this.validateImage(file);
    const filename = `${randomUUID()}.${png ? 'png' : 'jpg'}`;
    await this.media.save(workspace._id, filename, file!.buffer, 'workspaces');
    let updated;
    try {
      updated = await this.repository.updateLogo(
        userId,
        workspace._id,
        filename,
      );
      if (!updated) throw new NotFoundException('Usaha tidak ditemukan.');
    } catch (error) {
      await this.media
        .remove(workspace._id, filename, 'workspaces')
        .catch(() => undefined);
      throw error;
    }
    const previous = workspace.logoImage;
    if (previous && /^[0-9a-f-]{36}\.(png|jpg)$/.test(previous))
      await this.media
        .remove(workspace._id, previous, 'workspaces')
        .catch(() => undefined);
    return { workspace: updated };
  }

  async logo(userId: string) {
    const workspace = await this.workspace(userId);
    const filename = workspace.logoImage;
    if (!filename || !/^[0-9a-f-]{36}\.(png|jpg)$/.test(filename))
      throw new NotFoundException('Logo usaha tidak ditemukan.');
    return {
      contentType: filename.endsWith('.png') ? 'image/png' : 'image/jpeg',
      bytes: await this.media.read(workspace._id, filename, 'workspaces'),
    };
  }

  async removeLogo(userId: string) {
    const workspace = await this.workspace(userId);
    const filename = workspace.logoImage;
    const updated = await this.repository.updateLogo(
      userId,
      workspace._id,
      null,
    );
    if (!updated) throw new NotFoundException('Usaha tidak ditemukan.');
    if (filename && /^[0-9a-f-]{36}\.(png|jpg)$/.test(filename))
      await this.media
        .remove(workspace._id, filename, 'workspaces')
        .catch(() => undefined);
    return { workspace: updated };
  }
}
