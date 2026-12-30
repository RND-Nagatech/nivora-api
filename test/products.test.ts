import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { ProductMediaService } from '../src/integrations/firebase/product-media.service.js';
import { ProductsService } from '../src/modules/products/products.service.js';
import { ProductsRepository } from '../src/modules/products/products.repository.js';
import { physicalField } from '../src/database/persistence/document-mapper.js';
import {
  productSchema,
  stockMovementSchema,
  workspaceSchema,
} from '../src/modules/products/products.schemas.js';

test('workspace schema explicitly maps receipt identity into Indonesian embedded fields', () => {
  assert(workspaceSchema.path('profil_struk.nama_tampilan'));
  assert(workspaceSchema.path('profil_struk.no_hp'));
  assert(workspaceSchema.path('profil_struk.alamat'));
  assert(workspaceSchema.path('profil_struk.catatan_kaki'));
  assert.equal(workspaceSchema.path('receiptProfile.displayName'), undefined);
});

test('product catalog stays in the owned workspace and rejects foreign IDs', async () => {
  let listCalled = false;
  const absent = new ProductsService(
    {
      async workspaceForOwner() {
        return null;
      },
      async list() {
        listCalled = true;
        throw new Error('must not list another workspace');
      },
    } as unknown as ProductsRepository,
    {} as ProductMediaService,
  );
  assert.deepEqual(await absent.list('USR-000001', {}), {
    workspaceReady: false,
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  assert.equal(listCalled, false);
  await assert.rejects(
    () => absent.get('USR-000001', 'PRD-WS000002-000001'),
    ConflictException,
  );

  const scoped = new ProductsService(
    {
      async workspaceForOwner() {
        return { _id: 'WS-000001', businessName: 'Usaha' };
      },
      async find(workspace: string, product: string) {
        assert.equal(workspace, 'WS-000001');
        assert.equal(product, 'PRD-WS000002-000001');
        return null;
      },
    } as unknown as ProductsRepository,
    {} as ProductMediaService,
  );
  await assert.rejects(
    () => scoped.get('USR-000001', 'PRD-WS000002-000001'),
    NotFoundException,
  );
});

test('product creation normalizes SKU and rejects invalid catalog inputs', async () => {
  let saved = false;
  const service = new ProductsService(
    {
      async assertIndexes() {},
      async workspaceForOwner() {
        return { _id: 'WS-000001', businessName: 'Usaha' };
      },
      async skuExists(workspace: string, sku: string) {
        assert.equal(workspace, 'WS-000001');
        return sku === 'EXISTING';
      },
      async create(
        workspace: string,
        user: string,
        input: { name: string; sku?: string },
      ) {
        saved = true;
        assert.equal(workspace, 'WS-000001');
        assert.equal(user, 'USR-000001');
        assert.equal(input.name, 'Es Cincau');
        assert.equal(input.sku, 'CIN-001');
        return { _id: 'PRD-WS000001-000001' };
      },
    } as unknown as ProductsRepository,
    {} as ProductMediaService,
  );
  const input = {
    name: ' Es Cincau ',
    sku: 'cin-001',
    unit: 'pcs',
    productionDate: '2026-12-01',
    expiryDate: '2026-12-08',
    initialStock: 10,
  };
  await service.create('USR-000001', input);
  assert.equal(saved, true);
  await assert.rejects(
    () => service.create('USR-000001', { ...input, name: '   ' }),
    BadRequestException,
  );
  await assert.rejects(
    () => service.create('USR-000001', { ...input, sku: 'existing' }),
    ConflictException,
  );
  await assert.rejects(
    () => service.list('USR-000001', { page: '0' }),
    BadRequestException,
  );
});

test('new products require at least three calendar days of shelf life', async () => {
  const service = new ProductsService(
    {
      async assertIndexes() {},
      async workspaceForOwner() {
        return { _id: 'WS-000001' };
      },
      async create(
        _workspace: string,
        _user: string,
        input: { defaultShelfLifeDays: number },
      ) {
        return { days: input.defaultShelfLifeDays };
      },
    } as unknown as ProductsRepository,
    {} as ProductMediaService,
  );
  const input = {
    name: 'Produk',
    unit: 'pcs',
    productionDate: '2026-12-29',
    initialStock: 1,
  };
  for (const [expiryDate, days] of [
    ['2027-01-01', 3],
    ['2027-01-05', 7],
    ['2027-01-06', 8],
    ['2037-12-29', 4018],
  ] as const) {
    assert.deepEqual(
      await service.create('USR-000001', { ...input, expiryDate }),
      { days },
    );
  }
  for (const expiryDate of [
    '2026-12-28',
    '2026-12-29',
    '2026-12-31',
    '2027-02-30',
  ]) {
    await assert.rejects(
      () => service.create('USR-000001', { ...input, expiryDate }),
      BadRequestException,
    );
  }
});

test('catalog schemas use Indonesian physical fields and idempotent stock entry index', () => {
  assert.equal(productSchema.get('collection'), 'tm_produk');
  assert.equal(stockMovementSchema.get('collection'), 'th_mutasi_stok');
  assert.equal(physicalField('products', '_id'), 'kode_produk');
  assert.equal(physicalField('stockMovements', 'productId'), 'kode_produk');
  assert.ok(
    stockMovementSchema
      .indexes()
      .some(
        ([keys, options]) =>
          keys['kode_workspace'] === 1 &&
          keys['kunci_operasi'] === 1 &&
          keys['kunci_entri'] === 1 &&
          options.unique === true,
      ),
  );
});
