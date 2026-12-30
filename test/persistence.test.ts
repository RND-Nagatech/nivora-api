import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectionContracts } from '../src/database/persistence/collection-contracts.js';
import {
  newPhysicalDocument,
  physicalField,
  toLogicalDocument,
  toPhysicalDocument,
} from '../src/database/persistence/document-mapper.js';
import {
  physicalFilter,
  physicalProjection,
} from '../src/database/persistence/query-mapper.js';
import { physicalSchema } from '../src/database/persistence/physical-schema.js';
import {
  codeNamespace,
  formatCode,
} from '../src/database/persistence/business-codes.js';
import { workspaceFilter } from '../src/database/workspace-scope.js';

test('runtime naming registry matches every documented entity and field', () => {
  const design = JSON.parse(
    readFileSync('../docs/database/collection-contracts.json', 'utf8'),
  ) as { contracts: Record<string, Record<string, unknown>> };
  assert.deepEqual(
    Object.keys(collectionContracts).sort(),
    Object.keys(design.contracts).sort(),
  );
  for (const [entity, contract] of Object.entries(collectionContracts)) {
    const documented = design.contracts[entity];
    assert(documented);
    for (const [key, value] of Object.entries(contract))
      assert.deepEqual(value, documented[key], `${entity}.${key}`);
  }
});
test('business IDs map to codes without leaking private UUIDs, including projections', () => {
  const physical = newPhysicalDocument('products', {
    _id: 'PRD-WS000001-000001',
    workspaceId: 'WS-000001',
    name: 'Es cincau',
    unit: 'botol',
  });
  assert.equal(physical.kode_produk, 'PRD-WS000001-000001');
  assert.notEqual(physical._id, physical.kode_produk);
  assert.deepEqual(toLogicalDocument('products', physical), {
    _id: 'PRD-WS000001-000001',
    workspaceId: 'WS-000001',
    name: 'Es cincau',
    unit: 'botol',
  });
  assert.deepEqual(physicalProjection('products', ['_id', 'name']), {
    _id: 0,
    kode_produk: 1,
    nama_produk: 1,
  });
  assert.deepEqual(
    toLogicalDocument('products', {
      _id: physical._id,
      nama_produk: 'Es cincau',
    }),
    { name: 'Es cincau' },
  );
  assert.throws(
    () => newPhysicalDocument('products', { name: 'Tanpa kode' }),
    /Kode bisnis/,
  );
});
test('embedded mappings work in documents and paths, unknown fields never pass through', () => {
  assert.equal(
    physicalField('workspaces', 'receiptProfile.displayName'),
    'profil_struk.nama_tampilan',
  );
  assert.deepEqual(
    toPhysicalDocument('workspaces', {
      receiptProfile: { displayName: 'Usaha A', phone: '022000000' },
    }),
    { profil_struk: { nama_tampilan: 'Usaha A', no_hp: '022000000' } },
  );
  assert.deepEqual(
    toLogicalDocument('subscriptionPlans', {
      batas_pemakaian: { toko_aktif: 2 },
    }),
    { limits: { activeStores: 2 } },
  );
  assert.throws(
    () => toPhysicalDocument('products', { nama_produk: 'bypass' }),
    /tidak terdaftar/,
  );
  assert.throws(
    () => physicalField('products', 'constructor'),
    /tidak terdaftar/,
  );
  assert.throws(
    () => physicalField('products', '__proto__'),
    /tidak terdaftar/,
  );
  assert.throws(
    () => physicalField('workspaces', 'receiptProfile.constructor'),
    /kontrak/,
  );
  assert.throws(
    () => toPhysicalDocument('workspaces', { receiptProfile: { secret: 'x' } }),
    /nested/,
  );
  assert.throws(
    () => toPhysicalDocument('outbox', { payload: { anything: 'x' } }),
    /mapper fitur/,
  );
});
test('workspace scope stays outside caller conditions and dangerous Mongo operators are rejected', () => {
  const scoped = workspaceFilter(
    { userId: 'USR-000001', workspaceId: 'WS-000001' },
    { $or: [{ status: 'active' }, { name: 'A' }] },
  );
  assert.deepEqual(physicalFilter('products', scoped), {
    $and: [
      { kode_workspace: 'WS-000001' },
      { $or: [{ status: 'active' }, { nama_produk: 'A' }] },
    ],
  });
  assert.throws(
    () =>
      workspaceFilter(
        { userId: 'USR-000001', workspaceId: 'WS-000001' },
        { workspaceId: 'WS-000002' },
      ),
    /Scope client/,
  );
  assert.throws(
    () => physicalFilter('products', { $where: 'return true' }),
    /tidak terdaftar/,
  );
  assert.throws(
    () => physicalFilter('products', { name: { $regex: '.*' } }),
    /tidak didukung/,
  );
  assert.throws(
    () =>
      physicalFilter('products', {
        name: { $in: Array.from({ length: 101 }, () => 'x') },
      }),
    /tidak valid/,
  );
});
test('code namespaces separate global catalogs and each workspace and reject overflow', () => {
  assert.deepEqual(codeNamespace('subscriptionPlans'), {
    namespace: 'subscriptionPlans:global',
    prefix: 'PKT',
  });
  assert.deepEqual(codeNamespace('products', 'WS-000002'), {
    namespace: 'products:WS-000002',
    prefix: 'PRD-WS000002',
  });
  assert.equal(formatCode('PRD-WS000002', 7), 'PRD-WS000002-000007');
  assert.throws(() => codeNamespace('products'), /workspace/);
  assert.throws(
    () => codeNamespace('outbox', 'WS-000001'),
    /tidak memakai kode/,
  );
  assert.throws(() => formatCode('PRD', Number.MAX_SAFE_INTEGER + 1), /batas/);
});
test('physical schema retains logical validation, coded identity and private UUID without DB access', () => {
  const schema = physicalSchema('products', {
    name: { type: String, required: true },
    unit: { type: String, required: true },
  });
  assert.equal(schema.options.collection, 'tm_produk');
  assert.equal(schema.options.strict, 'throw');
  assert(schema.path('nama_produk').isRequired);
  assert(schema.path('kode_produk').isRequired);
  assert(schema.path('kode_workspace').isRequired);
  assert(schema.path('dibuat_pada'));
  assert.equal(schema.path('name'), undefined);
  assert.throws(
    () => physicalSchema('workspaces', { receiptProfile: { type: Object } }),
    /adapter fitur/,
  );
});
