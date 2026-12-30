import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import {
  AnalyticsService,
  reportPeriod,
} from '../src/modules/reports/analytics.service.js';
import type { AnalyticsRepository } from '../src/modules/reports/analytics.repository.js';
import type { ReportsRepository } from '../src/modules/reports/reports.repository.js';

const owners = {
  async findOwnerWorkspace() {
    return { id: 'WS-1', timezone: 'Asia/Jakarta', businessName: 'Usaha' };
  },
} as unknown as ReportsRepository;

test('report period follows workspace calendar across year boundary', () => {
  const p = reportPeriod('2026-12', 'Asia/Jakarta');
  assert.equal(p.from.toISOString(), '2026-11-30T17:00:00.000Z');
  assert.equal(p.to.toISOString(), '2026-12-31T17:00:00.000Z');
});

test('sales use confirmed sold quantity and snapshot amounts, excluding returns and destruction', async () => {
  const repository = {
    async stores(id: string) {
      assert.equal(id, 'WS-1');
      return [
        { id: 'T-1', name: 'Toko', active: true, createdAt: new Date(0) },
      ];
    },
    async inspections() {
      return [
        {
          storeId: 'T-1',
          productId: 'P-1',
          productName: 'Es',
          unit: 'pcs',
          reason: 'expired',
          sold: 6,
          remaining: 1,
          returned: 1,
          destroyed: 2,
          amount: 48000,
          destroyedValue: 16000,
        },
      ];
    },
    async latestRemaining() {
      return new Map([['P-1', 1]]);
    },
  } as unknown as AnalyticsRepository;
  const result = await new AnalyticsService(repository, owners).report(
    'U-1',
    'sales-products',
    '2026-12',
  );
  assert.equal(result.summary.units, 6);
  assert.equal(result.summary.amount, 48000);
  assert.equal(result.rows[0]?.remaining, 1);
  assert.equal(result.summary.destroyedValue, 16000);
});

test('ranking includes active stores with zero sales and orders by quantity', async () => {
  const repository = {
    async stores() {
      return [
        { id: 'T-1', name: 'A', active: true, createdAt: new Date(0) },
        { id: 'T-2', name: 'B', active: true, createdAt: new Date(0) },
      ];
    },
    async inspections() {
      return [
        {
          storeId: 'T-1',
          productId: 'P-1',
          sold: 4,
          remaining: 0,
          returned: 0,
          destroyed: 0,
          amount: 32000,
          destroyedValue: 0,
        },
      ];
    },
  } as unknown as AnalyticsRepository;
  const result = await new AnalyticsService(repository, owners).report(
    'U-1',
    'low-stores',
    '2026-12',
  );
  assert.deepEqual(
    result.rows.map((r) => r.id),
    ['T-2', 'T-1'],
  );
});

test('reports reject invalid filters and do not query without an owned workspace', async () => {
  const noOwner = {
    async findOwnerWorkspace() {
      return null;
    },
  } as unknown as ReportsRepository;
  const service = new AnalyticsService({} as AnalyticsRepository, noOwner);
  assert.equal(
    (await service.report('U-1', 'destroyed', '2026-12')).workspaceReady,
    false,
  );
  await assert.rejects(
    service.report('U-1', 'unknown', '2026-12'),
    BadRequestException,
  );
  await assert.rejects(
    service.report('U-1', 'destroyed', '2026-13'),
    BadRequestException,
  );
  await assert.rejects(
    service.report('U-1', 'destroyed', '2026-12', '$bad'),
    BadRequestException,
  );
});

test('destroyed report includes physical return disposal at its own receipt period', async () => {
  let checkedPeriod = false;
  const repository = {
    async stores() {
      return [
        { id: 'T-1', name: 'Toko', active: true, createdAt: new Date(0) },
      ];
    },
    async inspections() {
      return [];
    },
    async returnedDisposals(
      workspace: string,
      period: { from: Date; to: Date },
    ) {
      assert.equal(workspace, 'WS-1');
      assert.equal(period.from.toISOString(), '2026-11-30T17:00:00.000Z');
      checkedPeriod = true;
      return [
        {
          storeId: 'T-1',
          productId: 'P-1',
          productName: 'Produk',
          unit: 'pcs',
          reason: 'Kedaluwarsa',
          sold: 0,
          remaining: 0,
          returned: 0,
          destroyed: 25,
          amount: 0,
          destroyedValue: 200000,
        },
      ];
    },
  } as unknown as AnalyticsRepository;
  const result = await new AnalyticsService(repository, owners).report(
    'U-1',
    'destroyed',
    '2026-12',
  );
  assert.equal(checkedPeriod, true);
  assert.equal(result.summary.destroyed, 25);
  assert.equal(result.summary.destroyedValue, 200000);
  assert.equal(result.summary.amount, 0);
  assert.equal(result.rows[0]?.quantity, 25);
  assert.equal(result.rows[0]?.amount, 200000);
});
