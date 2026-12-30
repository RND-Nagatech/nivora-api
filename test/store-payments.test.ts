import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { StorePaymentsService } from '../src/modules/store-payments/store-payments.service.js';
import type { StorePaymentsRepository } from '../src/modules/store-payments/store-payments.repository.js';
import type { RecordStorePaymentDto } from '../src/modules/store-payments/store-payments.dto.js';

const input: RecordStorePaymentDto = {
  settlementId: 'TGH-WS000001-000001',
  amount: 25000,
  method: 'transfer',
};

test('payment uses owner workspace and stable request hash on retry', async () => {
  const calls: unknown[][] = [];
  const repository = {
    async workspace(userId: string) {
      assert.equal(userId, 'USR-000001');
      return { id: 'WS-000001', timezone: 'Asia/Jakarta' };
    },
    async record(...args: unknown[]) {
      calls.push(args);
      return { id: 'BYT-WS000001-000001' };
    },
  };
  const service = new StorePaymentsService(
    repository as unknown as StorePaymentsRepository,
  );
  const key = 'payment-1234567890';
  await service.record('USR-000001', input, key);
  await service.record('USR-000001', input, key);
  assert.equal(calls[0]![0], 'WS-000001');
  assert.equal(calls[0]![4], calls[1]![4]);
  await service.record('USR-000001', { ...input, amount: 30000 }, key);
  assert.notEqual(calls[0]![4], calls[2]![4]);
});

test('payment rejects missing workspace, invalid key, future date and excess balance', async () => {
  const repository = {
    async workspace(userId: string) {
      return userId === 'owner'
        ? { id: 'WS-000001', timezone: 'Asia/Jakarta' }
        : null;
    },
    async record() {
      throw new Error('PAYMENT_EXCEEDS_BALANCE');
    },
  };
  const service = new StorePaymentsService(
    repository as unknown as StorePaymentsRepository,
  );
  const key = 'payment-1234567890';
  await assert.rejects(service.record('owner', input), BadRequestException);
  await assert.rejects(service.record('other', input, key), NotFoundException);
  await assert.rejects(
    service.record('owner', { ...input, paidAt: '2999-01-01T00:00:00Z' }, key),
    BadRequestException,
  );
  await assert.rejects(service.record('owner', input, key), ConflictException);
});
