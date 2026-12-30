import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { HealthService } from '../src/health/health.service.js';

test('liveness is independent of DB, readiness fails closed when disconnected', async () => {
  const service = new HealthService({ readyState: 0 } as Connection);
  assert.equal(service.live().service, 'nivora-api');
  await assert.rejects(
    service.ready(),
    (error) =>
      error instanceof ServiceUnavailableException && error.getStatus() === 503,
  );
});
test('readiness caches ping but invalidates immediately when connection drops', async () => {
  let pings = 0;
  const fake = {
    readyState: 1,
    db: {
      admin: () => ({
        ping: async () => {
          pings++;
          return { ok: 1 };
        },
      }),
    },
  };
  const service = new HealthService(fake as unknown as Connection);
  assert.equal((await service.ready()).database, 'connected');
  await service.ready();
  assert.equal(pings, 1);
  fake.readyState = 0;
  await assert.rejects(service.ready());
  fake.readyState = 1;
  await service.ready();
  assert.equal(pings, 2);
});
test('database errors become safe readiness errors without upstream credentials', async () => {
  const service = new HealthService({
    readyState: 1,
    db: {
      admin: () => ({
        ping: async () => {
          throw new Error('private-db-password');
        },
      }),
    },
  } as unknown as Connection);
  await assert.rejects(service.ready(), (error) => {
    assert(error instanceof ServiceUnavailableException);
    assert(
      !JSON.stringify(error.getResponse()).includes('private-db-password'),
    );
    return true;
  });
});
