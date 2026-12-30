import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Connection } from 'mongoose';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import {
  businessToday,
  dayOffset,
  validateAllocation,
} from '../src/modules/inspections/inspections.rules.js';
import { InspectionsService } from '../src/modules/inspections/inspections.service.js';
import { InspectionsRepository } from '../src/modules/inspections/inspections.repository.js';
import { contractFor } from '../src/database/persistence/collection-contracts.js';
import { physicalField as f } from '../src/database/persistence/document-mapper.js';
const input = {
  batchId: 'IPT-WS000001-000001',
  version: 1,
  sold: 70,
  returned: 25,
  destroyed: 5,
  remaining: 0,
  variance: 0,
  destructionReason: 'Rusak',
};

test('only sold quantities produce a bill, with explicit reconciliation and reasons', () => {
  assert.equal(validateAllocation(100, 8000, input), 560000);
  assert.equal(
    validateAllocation(100, 8000, { ...input, sold: 0, returned: 95 }),
    0,
  );
  assert.throws(
    () => validateAllocation(100, 8000, { ...input, remaining: 1 }),
    /INVALID_ALLOCATION/,
  );
  assert.throws(
    () => validateAllocation(100, 8000, { ...input, destructionReason: '' }),
    /DESTRUCTION_REASON_REQUIRED/,
  );
  assert.throws(
    () =>
      validateAllocation(100, 8000, { ...input, destroyed: 0, variance: 5 }),
    /VARIANCE_REASON_REQUIRED/,
  );
  assert.equal(
    validateAllocation(100, 8000, {
      ...input,
      sold: 0,
      returned: 0,
      destroyed: 0,
      remaining: 100,
    }),
    0,
  );
  assert.throws(() => validateAllocation(100, 0, input), /INVALID_ALLOCATION/);
});
test('expiry tabs follow workspace calendar, including new year and leap day', () => {
  assert.equal(
    businessToday('Asia/Jakarta', new Date('2026-12-31T18:00:00Z')),
    '2027-01-01',
  );
  assert.equal(
    dayOffset('2026-12-31', 1).toISOString(),
    '2027-01-01T00:00:00.000Z',
  );
  assert.equal(
    dayOffset('2028-02-28', 1).toISOString(),
    '2028-02-29T00:00:00.000Z',
  );
});
test('posting derives workspace from authenticated owner and canonicalizes retries', async () => {
  const hashes: string[] = [];
  const tenants: string[] = [];
  const repository = {
    async workspace(user: string) {
      assert.equal(user, 'USR-000001');
      return { id: 'WS-000001', timezone: 'Asia/Jakarta' };
    },
    async assertIndexes() {},
    async create(
      ws: string,
      _user: string,
      _dto: unknown,
      _key: string,
      hash: string,
    ) {
      tenants.push(ws);
      hashes.push(hash);
      return { id: 'CEK-WS000001-000001' };
    },
  };
  const service = new InspectionsService(
    repository as unknown as InspectionsRepository,
  );
  await service.create(
    'USR-000001',
    { storeId: 'TOK-WS000001-000001', items: [input] },
    'same-key',
  );
  await service.create(
    'USR-000001',
    {
      storeId: 'TOK-WS000001-000001',
      items: [{ ...input, destructionReason: '  Rusak  ' }],
    },
    'same-key',
  );
  assert.deepEqual(tenants, ['WS-000001', 'WS-000001']);
  assert.equal(hashes[0], hashes[1]);
});
test('a missing workspace is an empty list and cannot post; missing indexes fail closed', async () => {
  const service = new InspectionsService({
    async workspace() {
      return null;
    },
  } as unknown as InspectionsRepository);
  const result = await service.list('USR', 'batches', {
    page: 1,
    limit: 20,
    expiry: 'all',
  });
  assert.equal(result.workspaceReady, false);
  assert.deepEqual(result.items, []);
  await assert.rejects(
    () => service.create('USR', { storeId: 'TOK', items: [input] }, 'same-key'),
    ConflictException,
  );
  const missing = new InspectionsService({
    async workspace() {
      return { id: 'WS-000001' };
    },
    async assertIndexes() {
      throw new Error('INSPECTION_INDEXES_REQUIRED');
    },
  } as unknown as InspectionsRepository);
  await assert.rejects(
    () => missing.receive('USR', 'ICK', { disposition: 'restock' }),
    ServiceUnavailableException,
  );
});
test('batch lookup scopes source, parent, store and expiry filter with pagination', async () => {
  let captured: any[] = [];
  const connection = {
    models: { BusinessCodeCounter: {} },
    collection(name: string) {
      assert.equal(name, contractFor('consignmentItems').collection);
      return {
        aggregate(pipeline: any[]) {
          captured = pipeline;
          return {
            maxTimeMS() {
              return this;
            },
            async toArray() {
              return [{ items: [], count: [] }];
            },
          };
        },
      };
    },
  };
  const repo = new InspectionsRepository(connection as unknown as Connection);
  await repo.batches(
    'WS-000002',
    { page: 2, limit: 20, expiry: 'tomorrow' },
    '2026-12-31',
  );
  assert.equal(
    captured[0].$match[f('consignmentItems', 'workspaceId')],
    'WS-000002',
  );
  assert.equal(
    captured[0].$match[f('consignmentItems', 'qtyRemainingAtStore')].$gt,
    0,
  );
  assert.equal(
    captured[0].$match[f('consignmentItems', 'expiryDate')].$gte.toISOString(),
    '2027-01-01T00:00:00.000Z',
  );
  for (const stage of captured.filter((p) => p.$lookup))
    assert.equal(stage.$lookup.pipeline[0].$match.kode_workspace, 'WS-000002');
  assert.equal(captured.at(-1).$facet.items[0].$skip, 20);
});

test('replay returns the committed inspection without opening a new transaction', async () => {
  const connection = {
    models: { BusinessCodeCounter: {} },
    collection() {
      return {
        async findOne(query: any) {
          assert.equal(query.kode_workspace, 'WS-000001');
          return {
            kode_pengecekan: 'CEK-WS000001-000001',
            hash_permintaan: 'abc',
          };
        },
      };
    },
    async startSession() {
      assert.fail('replay must not mutate inventory');
    },
  };
  const repo = new InspectionsRepository(connection as unknown as Connection);
  const dto = { storeId: 'TOK-WS000001-000001', items: [input] };
  assert.deepEqual(
    await repo.create('WS-000001', 'USR', dto, 'same-key', 'abc'),
    { id: 'CEK-WS000001-000001' },
  );
  await assert.rejects(
    () => repo.create('WS-000001', 'USR', dto, 'same-key', 'different'),
    /IDEMPOTENCY_CONFLICT/,
  );
});

test('receiving the same return twice does not add stock or ledger again', async () => {
  let writes = 0;
  const connection = {
    models: { BusinessCodeCounter: {} },
    collection() {
      return {
        async findOne(query: any) {
          assert.equal(query.kode_workspace, 'WS-000001');
          return {
            retur_diterima_pada: new Date(),
            penanganan_retur: 'restock',
          };
        },
        async updateOne() {
          writes++;
        },
        async insertOne() {
          writes++;
        },
      };
    },
    async startSession() {
      return {
        async withTransaction(fn: () => Promise<void>) {
          await fn();
        },
        async endSession() {},
      };
    },
  };
  const repo = new InspectionsRepository(connection as unknown as Connection);
  await repo.receive('WS-000001', 'Asia/Jakarta', 'USR', 'ICK', {
    disposition: 'restock',
  });
  await repo.receive('WS-000001', 'Asia/Jakarta', 'USR', 'ICK', {
    disposition: 'restock',
  });
  assert.equal(writes, 0);
  await assert.rejects(
    () =>
      repo.receive('WS-000001', 'Asia/Jakarta', 'USR', 'ICK', {
        disposition: 'discard',
        reason: 'Rusak',
      }),
    /RETURN_ALREADY_RECEIVED/,
  );
});

function memoryDatabase(expiry = '2099-01-01') {
  type Row = Record<string, any>;
  const data = new Map<string, Row[]>();
  const table = (entity: Parameters<typeof contractFor>[0]) => {
    const name = contractFor(entity).collection;
    if (!data.has(name)) data.set(name, []);
    return data.get(name)!;
  };
  table('stores').push({
    kode_toko: 'TOK-WS000001-000001',
    kode_workspace: 'WS-000001',
  });
  table('consignments').push({
    kode_penitipan: 'PTP-WS000001-000001',
    kode_workspace: 'WS-000001',
    kode_toko: 'TOK-WS000001-000001',
    status: 'confirmed',
  });
  table('consignmentItems').push({
    kode_item_penitipan: input.batchId,
    kode_penitipan: 'PTP-WS000001-000001',
    kode_workspace: 'WS-000001',
    kode_toko: 'TOK-WS000001-000001',
    kode_produk: 'PRD-WS000001-000001',
    status: 'active',
    versi: 1,
    jumlah_sisa_di_toko: 100,
    harga_titip_snapshot: 8000,
    nama_produk_snapshot: 'Produk',
    satuan_snapshot: 'pcs',
    tanggal_produksi: new Date('2020-01-01'),
    kedaluwarsa_pada: new Date(expiry),
  });
  table('products').push({
    kode_produk: 'PRD-WS000001-000001',
    kode_workspace: 'WS-000001',
    status: 'active',
    jumlah_stok_pemilik: 10,
    versi: 1,
    tanggal_produksi: new Date('2020-01-01'),
    kedaluwarsa_pada: new Date(expiry),
  });
  const counters = new Map<string, number>();
  const matches = (row: Row, query: Row) =>
    Object.entries(query).every(([k, v]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('$gt' in v) return row[k] > v.$gt;
        if ('$lte' in v) return row[k] <= v.$lte;
        if ('$exists' in v) return (row[k] !== undefined) === v.$exists;
      }
      if (v instanceof Date)
        return row[k] instanceof Date && row[k].getTime() === v.getTime();
      return row[k] === v;
    });
  const session = {
    async withTransaction(fn: () => Promise<void>) {
      const snapshot = structuredClone(data);
      try {
        await fn();
      } catch (error) {
        data.clear();
        for (const [k, v] of snapshot) data.set(k, v);
        throw error;
      }
    },
    async endSession() {},
  };
  const connection = {
    models: {
      BusinessCodeCounter: {
        findOneAndUpdate(query: Row) {
          const n = (counters.get(query._id) ?? 0) + 1;
          counters.set(query._id, n);
          return {
            lean() {
              return {
                async exec() {
                  return { urutan: n };
                },
              };
            },
          };
        },
      },
    },
    collection(name: string) {
      if (!data.has(name)) data.set(name, []);
      return {
        async findOne(query: Row) {
          return data.get(name)!.find((r) => matches(r, query)) ?? null;
        },
        async updateOne(query: Row, update: Row, options: Row) {
          assert.equal(options.session, session);
          const row = data.get(name)!.find((r) => matches(r, query));
          if (!row) return { matchedCount: 0 };
          Object.assign(row, update.$set ?? {});
          for (const [k, n] of Object.entries(update.$inc ?? {}))
            row[k] = (row[k] ?? 0) + Number(n);
          return { matchedCount: 1 };
        },
        async insertOne(row: Row, options: Row) {
          assert.equal(options.session, session);
          data.get(name)!.push(row);
          return {};
        },
      };
    },
    async startSession() {
      return session;
    },
  };
  return {
    repo: new InspectionsRepository(connection as unknown as Connection),
    table,
  };
}

test('posting sale and returns updates store balance, bill and separate ledger legs atomically', async () => {
  const { repo, table } = memoryDatabase();
  const result = await repo.create(
    'WS-000001',
    'USR',
    { storeId: 'TOK-WS000001-000001', items: [input] },
    'posting-key',
    'hash',
  );
  assert.match(result.id, /^CEK-WS000001-/);
  assert.equal(table('consignmentItems')[0]!.jumlah_sisa_di_toko, 0);
  assert.equal(table('consignmentItems')[0]!.status, 'depleted');
  assert.equal(table('products')[0]!.jumlah_stok_pemilik, 10);
  assert.equal(table('settlements')[0]!.jumlah_tagihan, 560000);
  assert.equal(table('settlements')[0]!.sisa_tagihan, 560000);
  assert.deepEqual(
    table('stockMovements').map((r) => [r.jenis_mutasi, r.jumlah_keluar]),
    [
      ['sale', 70],
      ['return', 25],
      ['destruction', 5],
    ],
  );
  assert(table('inspections')[0]!.dibuat_pada instanceof Date);
  const itemId = table('inspectionItems')[0]!.kode_item_pengecekan;
  await repo.receive('WS-000001', 'Asia/Jakarta', 'USR', itemId, {
    disposition: 'restock',
  });
  assert.equal(table('products')[0]!.jumlah_stok_pemilik, 35);
  await repo.receive('WS-000001', 'Asia/Jakarta', 'USR', itemId, {
    disposition: 'restock',
  });
  assert.equal(table('products')[0]!.jumlah_stok_pemilik, 35);
  assert.equal(table('stockMovements').length, 4);
});

test('expired returns cannot restock and disposal leaves owner sellable stock unchanged', async () => {
  const { repo, table } = memoryDatabase('2020-01-02');
  await repo.create(
    'WS-000001',
    'USR',
    { storeId: 'TOK-WS000001-000001', items: [input] },
    'expired-key',
    'hash',
  );
  const itemId = table('inspectionItems')[0]!.kode_item_pengecekan;
  await assert.rejects(
    () =>
      repo.receive('WS-000001', 'Asia/Jakarta', 'USR', itemId, {
        disposition: 'restock',
      }),
    /RETURN_NOT_SELLABLE/,
  );
  assert.equal(table('products')[0]!.jumlah_stok_pemilik, 10);
  await repo.receive('WS-000001', 'Asia/Jakarta', 'USR', itemId, {
    disposition: 'discard',
    reason: 'Kedaluwarsa',
  });
  assert.equal(table('products')[0]!.jumlah_stok_pemilik, 10);
  assert.equal(table('inspectionItems')[0]!.jumlah_retur_dimusnahkan, 25);
  assert.deepEqual(
    table('stockMovements')
      .slice(-2)
      .map((r) => [r.jenis_mutasi, r.jumlah_masuk, r.jumlah_keluar]),
    [
      ['return', 25, 0],
      ['destruction', 0, 25],
    ],
  );
});

test('a stale second batch rolls back the first allocation, bill, item and ledger', async () => {
  const { repo, table } = memoryDatabase();
  await assert.rejects(
    () =>
      repo.create(
        'WS-000001',
        'USR',
        {
          storeId: 'TOK-WS000001-000001',
          items: [input, { ...input, batchId: 'IPT-WS000001-999999' }],
        },
        'rollback-key',
        'hash',
      ),
    /BATCH_CHANGED/,
  );
  assert.equal(table('consignmentItems')[0]!.jumlah_sisa_di_toko, 100);
  assert.equal(table('consignmentItems')[0]!.versi, 1);
  for (const entity of [
    'inspections',
    'inspectionItems',
    'settlements',
    'stockMovements',
    'activityLogs',
  ] as const)
    assert.equal(table(entity).length, 0);
});

test('a zero-sale visit preserves physical stock and does not create a bill', async () => {
  const { repo, table } = memoryDatabase('2020-01-02');
  await repo.create(
    'WS-000001',
    'USR',
    {
      storeId: 'TOK-WS000001-000001',
      items: [{ ...input, sold: 0, returned: 0, destroyed: 0, remaining: 100 }],
    },
    'zero-visit-key',
    'hash',
  );
  assert.equal(table('consignmentItems')[0]!.jumlah_sisa_di_toko, 100);
  assert.equal(table('consignmentItems')[0]!.status, 'active');
  assert.equal(table('settlements').length, 0);
  assert.equal(table('stockMovements').length, 0);
  assert.equal(table('inspections').length, 1);
});

test('history passes the owned workspace and keeps search bounded', async () => {
  let tenant = '';
  let captured: { page: number; limit: number; search: string } | undefined;
  const service = new InspectionsService({
    async workspace() {
      return { id: 'WS-000001' };
    },
    async history(
      id: string,
      query: { page: number; limit: number; search: string },
    ) {
      tenant = id;
      captured = query;
      return {
        items: [
          {
            id: 'CEK-WS000001-000001',
            documentNo: 'CEK-WS000001-000001',
            storeName: 'Toko A',
            inspectionDate: new Date('2026-12-24T00:00:00.000Z'),
            itemCount: 2,
            totalBill: 48000,
          },
        ],
        total: 1,
      };
    },
  } as unknown as InspectionsRepository);
  const result = await service.history('USR-000001', {
    page: 2,
    limit: 10,
    expiry: 'all',
    search: '  toko  ',
  });
  assert.equal(tenant, 'WS-000001');
  assert.deepEqual(captured, { page: 2, limit: 10, search: 'toko' });
  assert.equal(result.workspaceReady, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.total, 1);
});

test('history without a workspace returns the canonical empty contract', async () => {
  const service = new InspectionsService({
    async workspace() {
      return null;
    },
  } as unknown as InspectionsRepository);
  const result = await service.history('USR-000001', {
    page: 1,
    limit: 20,
    expiry: 'all',
  });
  assert.equal(result.workspaceReady, false);
  assert.deepEqual(result.items, []);
  assert.equal(result.total, 0);
});

test('inspection receipt resolves identity, bill and item allocation', async () => {
  let tenant = '';
  const service = new InspectionsService({
    async workspace() {
      return { id: 'WS-000001' };
    },
    async receipt(id: string, inspectionId: string) {
      tenant = id;
      return {
        id: inspectionId,
        documentNo: 'CEK-WS000001-000001',
        storeName: 'Toko A',
        inspectionDate: new Date('2026-12-24T00:00:00.000Z'),
        businessName: 'Dapur Berkah',
        receiptPhone: '0812',
        receiptAddress: null,
        receiptFooter: 'Terima kasih',
        items: [
          {
            productName: 'Es Cincau',
            unit: 'botol',
            qtyBefore: 10,
            sold: 6,
            remainAtStore: 1,
            returned: 1,
            destroyed: 2,
            variance: 0,
            unitPrice: 8000,
            destructionReason: 'Basi',
            notes: null,
          },
        ],
        totalBill: 48000,
      };
    },
  } as unknown as InspectionsRepository);
  const receipt = await service.receipt('USR-000001', 'CEK-WS000001-000001');
  assert.equal(tenant, 'WS-000001');
  assert.equal(receipt.businessName, 'Dapur Berkah');
  assert.equal(receipt.totalBill, 48000);
  assert.equal(receipt.items[0]!.sold, 6);
  assert.equal(receipt.items[0]!.remainAtStore, 1);
});

test('inspection receipt rejects a missing document', async () => {
  const service = new InspectionsService({
    async workspace() {
      return { id: 'WS-000001' };
    },
    async receipt() {
      return null;
    },
  } as unknown as InspectionsRepository);
  await assert.rejects(
    () => service.receipt('USR-000001', 'CEK-MISSING'),
    /Pengecekan tidak ditemukan/,
  );
});
