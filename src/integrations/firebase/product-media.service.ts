import { Injectable, NotFoundException } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FirebaseAdminService } from './firebase-admin.service.js';
import { mediaKey } from './media-key.js';
import type { MediaKind } from './media-key.js';

export type { MediaKind } from './media-key.js';

const directory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../uploads/products',
);
const filenamePattern = /^[0-9a-f-]{36}\.(png|jpg)$/;

@Injectable()
export class ProductMediaService {
  constructor(private readonly firebase: FirebaseAdminService) {}

  private key(workspaceId: string, filename: string, kind: MediaKind): string {
    if (
      !/^[A-Za-z0-9_-]{1,120}$/.test(workspaceId) ||
      !filenamePattern.test(filename)
    )
      throw new NotFoundException('Foto produk tidak ditemukan.');
    return mediaKey(kind, workspaceId, filename);
  }

  private directory(kind: MediaKind): string {
    switch (kind) {
      case 'stores':
        return resolve(directory, '../stores');
      case 'workspaces':
        return resolve(directory, '../workspaces');
      default:
        return directory;
    }
  }

  async save(
    workspaceId: string,
    filename: string,
    bytes: Buffer,
    kind: MediaKind = 'products',
  ): Promise<void> {
    const key = this.key(workspaceId, filename, kind);
    if (this.firebase.storageEnabled) {
      await this.firebase
        .bucket()
        .file(key)
        .save(bytes, {
          resumable: false,
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: {
            contentType: filename.endsWith('.png') ? 'image/png' : 'image/jpeg',
            cacheControl: 'private, no-store',
          },
        });
      return;
    }
    await mkdir(this.directory(kind), { recursive: true });
    await writeFile(join(this.directory(kind), filename), bytes, {
      flag: 'wx',
    });
  }

  async read(
    workspaceId: string,
    filename: string,
    kind: MediaKind = 'products',
  ): Promise<Buffer> {
    const key = this.key(workspaceId, filename, kind);
    try {
      if (this.firebase.storageEnabled) {
        const [bytes] = await this.firebase.bucket().file(key).download();
        return bytes;
      }
      return await readFile(join(this.directory(kind), filename));
    } catch (error) {
      const code = (error as { code?: string | number }).code;
      if (code === 'ENOENT' || code === 404)
        throw new NotFoundException('Foto produk tidak tersedia.');
      throw error;
    }
  }

  async remove(
    workspaceId: string,
    filename: string,
    kind: MediaKind = 'products',
  ): Promise<void> {
    const key = this.key(workspaceId, filename, kind);
    if (this.firebase.storageEnabled) {
      await this.firebase.bucket().file(key).delete({ ignoreNotFound: true });
      // A migrated image can still have a local copy.
      await rm(join(this.directory(kind), filename), { force: true });
      return;
    }
    await rm(join(this.directory(kind), filename), { force: true });
  }
}
