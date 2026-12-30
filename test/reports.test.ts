import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import {
  dashboardMonth,
  previousMonth,
  ReportsService,
} from '../src/modules/reports/reports.service.js';
import { ReportsRepository } from '../src/modules/reports/reports.repository.js';

test('dashboard validates month and crosses the year boundary', () => {
  assert.equal(dashboardMonth('2026-12'), '2026-12');
  assert.equal(previousMonth('2026-01'), '2025-12');
  assert.throws(() => dashboardMonth('2026-13'), BadRequestException);
});

test('dashboard never queries business collections without an owned workspace', async () => {
  const repository = {
    async findOwnerWorkspace(id: string) {
      assert.equal(id, 'USR-000001');
      return null;
    },
    async salesByDay() {
      throw new Error('Should not query sales');
    },
  };
  const service = new ReportsService(
    repository as unknown as ReportsRepository,
  );
  const result = await service.dashboard('USR-000001', '2026-12');
  assert.equal(result.workspaceReady, false);
  assert.equal(result.totalSales, 0);
  assert.equal(result.soldUnits, 0);
  assert.equal(result.growthPercent, null);
});

test('dashboard sums only selected month and keeps growth unavailable without baseline', async () => {
  const repository = {
    async findOwnerWorkspace() {
      return {
        id: 'WS-000001',
        businessName: 'Usaha',
        timezone: 'Asia/Jakarta',
      };
    },
    async salesByDay(workspace: string, timezone: string, months: string[]) {
      assert.equal(workspace, 'WS-000001');
      assert.equal(timezone, 'Asia/Jakarta');
      assert.deepEqual(months, ['2026-12', '2026-11']);
      return [
        { day: '2026-12-01', amount: 8000, soldUnits: 1 },
        { day: '2026-12-02', amount: 12000, soldUnits: 3 },
      ];
    },
    async outstanding() {
      return 6000;
    },
    async consignedQty() {
      return 4;
    },
    async expiringBatches() {
      return 1;
    },
    async recentActivities() {
      return [];
    },
    async receivedInMonth() {
      return 3000;
    },
  };
  const service = new ReportsService(
    repository as unknown as ReportsRepository,
  );
  const result = await service.dashboard('USR-000001', '2026-12');
  assert.equal(result.totalSales, 20000);
  assert.equal(result.soldUnits, 4);
  assert.equal(result.receivedAmount, 20000);
  assert.equal(result.previousSales, 0);
  assert.equal(result.growthPercent, null);
  assert.equal(result.outstanding, 0);
});

test('dashboard growth is calculated from actual previous-month sales', async () => {
  const repository = {
    async findOwnerWorkspace() {
      return {
        id: 'WS-000001',
        businessName: 'Usaha',
        timezone: 'Asia/Jakarta',
      };
    },
    async salesByDay() {
      return [
        { day: '2026-11-08', amount: 100000, soldUnits: 10 },
        { day: '2026-12-08', amount: 112000, soldUnits: 14 },
      ];
    },
    async outstanding() {
      return 0;
    },
    async consignedQty() {
      return 0;
    },
    async expiringBatches() {
      return 0;
    },
    async recentActivities() {
      return [];
    },
    async receivedInMonth() {
      return 3000;
    },
  };
  const service = new ReportsService(
    repository as unknown as ReportsRepository,
  );
  const result = await service.dashboard('USR-000001', '2026-12');
  assert.equal(result.totalSales, 112000);
  assert.equal(result.soldUnits, 14);
  assert.equal(result.previousSales, 100000);
  assert.equal(result.growthPercent, 12);
  assert.deepEqual(result.salesTrend, [{ day: '2026-12-08', amount: 112000 }]);
});
