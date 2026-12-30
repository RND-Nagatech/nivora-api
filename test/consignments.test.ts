import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { physicalField as field } from '../src/database/persistence/document-mapper.js';
import { ConsignmentsRepository } from '../src/modules/consignments/consignments.repository.js';
import { ConsignmentsService } from '../src/modules/consignments/consignments.service.js';
import { ListConsignmentsDto } from '../src/modules/consignments/consignments.dto.js';

const workspace = { _id: 'WS-000001', businessName: 'Usaha' };
const createInput = {
  storeId: 'TOK-WS000001-000001',
  consignmentDate: '2026-12-24T00:00:00.000Z',
  items: [
    {
      productId: 'PRD-WS000001-000001',
      qty: 2,
      unitPrice: 8000,
      shelfLifeDays: 7,
    },
  ],
};

test('consignment list accepts bounded comma-separated multi-value filters', async () => {
  const dto = plainToInstance(ListConsignmentsDto, {
    storeIds: 'TOK-WS000001-000001,TOK-WS000001-000002',
    productIds: ['PRD-WS000001-000001', 'PRD-WS000001-000002'],
  });

  assert.deepEqual(dto.storeIds, [
    'TOK-WS000001-000001',
    'TOK-WS000001-000002',
  ]);
  assert.deepEqual(dto.productIds, [
    'PRD-WS000001-000001',
    'PRD-WS000001-000002',
  ]);
  assert.deepEqual(await validate(dto), []);

  const oversized = plainToInstance(ListConsignmentsDto, {
    storeIds: Array.from({ length: 101 }, (_, index) => `TOK-${index}`),
  });
  assert.ok(
    (await validate(oversized)).some((error) => error.property === 'storeIds'),
  );
});

test('consignment list is workspace scoped and normalizes inclusive period bounds', async () => {
  let capturedWorkspace = '';
  let capturedFilters: Record<string, unknown> | undefined;
  const service = new ConsignmentsService({
    async workspaceForOwner() {
      return workspace;
    },
    async list(id: string, filters: Record<string, unknown>) {
      capturedWorkspace = id;
      capturedFilters = filters;
      return { workspaceReady: true, items: [], total: 0 };
    },
  } as unknown as ConsignmentsRepository);

  await service.list('USR-000001', {
    status: 'confirmed',
    storeId: 'TOK-WS000001-000001',
    storeIds: ['TOK-WS000001-000002', 'TOK-WS000001-000002'],
    productIds: ['PRD-WS000001-000001', 'PRD-WS000001-000002'],
    fromDate: '2026-12-01T10:00:00.000Z',
    toDate: '2026-12-24T15:00:00.000Z',
    page: 2,
    limit: 10,
  });

  assert.equal(capturedWorkspace, workspace._id);
  assert.equal(capturedFilters?.status, 'confirmed');
  assert.deepEqual(capturedFilters?.storeIds, [
    'TOK-WS000001-000002',
    'TOK-WS000001-000001',
  ]);
  assert.deepEqual(capturedFilters?.productIds, [
    'PRD-WS000001-000001',
    'PRD-WS000001-000002',
  ]);
  assert.equal(
    (capturedFilters?.fromDate as Date).toISOString(),
    '2026-12-01T00:00:00.000Z',
  );
  assert.equal(
    (capturedFilters?.toDate as Date).toISOString(),
    '2026-12-25T00:00:00.000Z',
  );
  assert.equal(capturedFilters?.page, 2);
  assert.equal(capturedFilters?.limit, 10);
});

test('consignment without a workspace returns canonical empty summary', async () => {
  const service = new ConsignmentsService({
    async workspaceForOwner() {
      return null;
    },
  } as unknown as ConsignmentsRepository);

  assert.deepEqual(await service.list('USR-000001', {}), {
    workspaceReady: false,
    items: [],
    total: 0,
    page: 1,
    limit: 20,
    summary: { totalConsignments: 0, totalQty: 0, totalValue: 0 },
  });
});

test('consignment create requires an idempotency key and rejects duplicate products', async () => {
  let createCalled = false;
  const product = {
    [field('products', '_id')]: 'PRD-WS000001-000001',
    [field('products', 'name')]: 'Es Cincau',
    [field('products', 'unit')]: 'botol',
    [field('products', 'defaultShelfLifeDays')]: 7,
    [field('products', 'status')]: 'active',
  };
  const service = new ConsignmentsService({
    async assertOperationalIndexes() {},
    async workspaceForOwner() {
      return workspace;
    },
    collection() {
      return { findOne: async () => product };
    },
    async effectivePrice() {
      return 8000;
    },
    async create() {
      createCalled = true;
      return { _id: 'PTP-WS000001-000001' };
    },
  } as unknown as ConsignmentsRepository);

  await assert.rejects(
    () => service.create('USR-000001', createInput),
    BadRequestException,
  );
  await assert.rejects(
    () =>
      service.create(
        'USR-000001',
        { ...createInput, items: [...createInput.items, ...createInput.items] },
        'consignment.create:retry-1',
      ),
    BadRequestException,
  );
  assert.equal(createCalled, false);
});

test('consignment create fails closed until operational indexes exist', async () => {
  const service = new ConsignmentsService({
    async assertOperationalIndexes() {
      throw new Error('CONSIGNMENT_INDEXES_REQUIRED');
    },
    async workspaceForOwner() {
      return workspace;
    },
  } as unknown as ConsignmentsRepository);

  await assert.rejects(
    () =>
      service.create('USR-000001', createInput, 'consignment.create:retry-2'),
    ServiceUnavailableException,
  );
});

test('consignment create maps idempotency key reuse to a conflict', async () => {
  const product = {
    [field('products', '_id')]: 'PRD-WS000001-000001',
    [field('products', 'name')]: 'Es Cincau',
    [field('products', 'unit')]: 'botol',
    [field('products', 'defaultShelfLifeDays')]: 7,
    [field('products', 'productionDate')]: new Date('2026-12-20T00:00:00.000Z'),
    [field('products', 'expiryDate')]: new Date('2026-12-27T00:00:00.000Z'),
    [field('products', 'status')]: 'active',
  };
  const service = new ConsignmentsService({
    async assertOperationalIndexes() {},
    async workspaceForOwner() {
      return workspace;
    },
    collection() {
      return { findOne: async () => product };
    },
    async effectivePrice() {
      return 8000;
    },
    async create() {
      throw new Error('IDEMPOTENCY_CONFLICT');
    },
  } as unknown as ConsignmentsRepository);

  await assert.rejects(
    () =>
      service.create('USR-000001', createInput, 'consignment.create:retry-3'),
    ConflictException,
  );
});

test('receipt identity follows saved receipt settings over old snapshots', async () => {
  const consignment = {
    _id: 'CON-WS000001-000001',
    status: 'confirmed',
    documentNo: 'PJ-0001',
    storeNameSnapshot: 'Toko A',
    consignmentDate: '2026-12-24T00:00:00.000Z',
    notes: null,
    receiptNameSnapshot: 'Nama Lama',
    receiptPhoneSnapshot: '0811-lama',
    receiptAddressSnapshot: 'Alamat lama',
    receiptFooterSnapshot: 'Footer lama',
    items: [{ qtyPlaced: 2, unitPriceSnapshot: 8000 }],
  };
  const service = new ConsignmentsService({
    async workspaceForOwner() {
      return {
        ...workspace,
        receiptProfile: {
          displayName: 'Dapur Berkah',
          phone: '081234567890',
          address: 'Jl. Melati No. 10',
          footerText: 'Terima kasih',
        },
      };
    },
    async get() {
      return consignment;
    },
  } as unknown as ConsignmentsRepository);

  const receipt = await service.receipt('USR-000001', consignment._id);

  assert.equal(receipt.businessName, 'Dapur Berkah');
  assert.equal(receipt.receiptPhone, '081234567890');
  assert.equal(receipt.receiptAddress, 'Jl. Melati No. 10');
  assert.equal(receipt.receiptFooter, 'Terima kasih');
});

test('receipt identity falls back to old snapshot without saved settings', async () => {
  const consignment = {
    _id: 'CON-WS000001-000002',
    status: 'confirmed',
    documentNo: 'PJ-0002',
    storeNameSnapshot: 'Toko B',
    consignmentDate: '2026-12-25T00:00:00.000Z',
    notes: null,
    receiptNameSnapshot: 'Nama Lama',
    receiptPhoneSnapshot: '0811-lama',
    receiptAddressSnapshot: null,
    receiptFooterSnapshot: null,
    items: [],
  };
  const service = new ConsignmentsService({
    async workspaceForOwner() {
      return workspace;
    },
    async get() {
      return consignment;
    },
  } as unknown as ConsignmentsRepository);

  const receipt = await service.receipt('USR-000001', consignment._id);

  assert.equal(receipt.businessName, 'Nama Lama');
  assert.equal(receipt.receiptPhone, '0811-lama');
  assert.equal(receipt.receiptAddress, null);
  assert.equal(receipt.receiptFooter, null);
});
