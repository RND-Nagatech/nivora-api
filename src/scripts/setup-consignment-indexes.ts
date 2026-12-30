import { createConnection } from 'mongoose';
import { validateEnvironment } from '../config/environment.js';
import {
  contractFor,
  type EntityName,
} from '../database/persistence/collection-contracts.js';
import { physicalField as field } from '../database/persistence/document-mapper.js';

// Manual maintenance command; never invoked during API startup.
const env = validateEnvironment(process.env);
const connection = createConnection(env.MONGODB_URI, {
  autoIndex: false,
  autoCreate: false,
  serverSelectionTimeoutMS: 5000,
});

type IndexSpec = {
  entity: EntityName;
  name: string;
  keys: Record<string, 1 | -1>;
  unique?: boolean;
  partialFilterExpression?: Record<string, unknown>;
};

const specs: IndexSpec[] = [
  {
    entity: 'stores',
    name: 'store_code_unique',
    keys: { [field('stores', '_id')]: 1 },
    unique: true,
  },
  {
    entity: 'stores',
    name: 'store_workspace_status_name',
    keys: {
      [field('stores', 'workspaceId')]: 1,
      [field('stores', 'status')]: 1,
      [field('stores', 'name')]: 1,
    },
  },
  {
    entity: 'storePrices',
    name: 'store_price_effective_lookup',
    keys: {
      [field('storePrices', 'workspaceId')]: 1,
      [field('storePrices', 'storeId')]: 1,
      [field('storePrices', 'productId')]: 1,
      [field('storePrices', 'effectiveFrom')]: -1,
    },
  },
  {
    entity: 'consignments',
    name: 'consignment_code_unique',
    keys: { [field('consignments', '_id')]: 1 },
    unique: true,
  },
  {
    entity: 'consignments',
    name: 'consignment_store_history',
    keys: {
      [field('consignments', 'workspaceId')]: 1,
      [field('consignments', 'storeId')]: 1,
      [field('consignments', 'consignmentDate')]: -1,
    },
  },
  {
    entity: 'consignments',
    name: 'consignment_status_period',
    keys: {
      [field('consignments', 'workspaceId')]: 1,
      [field('consignments', 'status')]: 1,
      [field('consignments', 'consignmentDate')]: -1,
    },
  },
  {
    entity: 'consignments',
    name: 'consignment_creation_key_unique',
    keys: {
      [field('consignments', 'workspaceId')]: 1,
      [field('consignments', 'creationKey')]: 1,
    },
    unique: true,
    partialFilterExpression: {
      [field('consignments', 'creationKey')]: { $type: 'string' },
    },
  },
  {
    entity: 'consignments',
    name: 'consignment_operation_key_unique',
    keys: {
      [field('consignments', 'workspaceId')]: 1,
      [field('consignments', 'operationKey')]: 1,
    },
    unique: true,
    partialFilterExpression: {
      [field('consignments', 'operationKey')]: { $type: 'string' },
    },
  },
  {
    entity: 'consignmentItems',
    name: 'consignment_item_code_unique',
    keys: { [field('consignmentItems', '_id')]: 1 },
    unique: true,
  },
  {
    entity: 'consignmentItems',
    name: 'consignment_item_header',
    keys: {
      [field('consignmentItems', 'workspaceId')]: 1,
      [field('consignmentItems', 'consignmentId')]: 1,
    },
  },
  {
    entity: 'consignmentItems',
    name: 'consignment_item_expiry',
    keys: {
      [field('consignmentItems', 'workspaceId')]: 1,
      [field('consignmentItems', 'storeId')]: 1,
      [field('consignmentItems', 'productId')]: 1,
      [field('consignmentItems', 'expiryDate')]: 1,
    },
  },
  {
    entity: 'stockMovements',
    name: 'stock_operation_entry_unique',
    keys: {
      [field('stockMovements', 'workspaceId')]: 1,
      [field('stockMovements', 'operationKey')]: 1,
      [field('stockMovements', 'entryKey')]: 1,
    },
    unique: true,
  },
];

let stage = 'connect';
let collectionName = '';
let indexName = '';
try {
  await connection.asPromise();
  for (const entity of [
    'stores',
    'storePrices',
    'consignments',
    'consignmentItems',
    'stockMovements',
  ] as const) {
    collectionName = contractFor(entity).collection;
    stage = 'createCollection';
    try {
      await connection.db!.createCollection(collectionName);
    } catch (error) {
      if (!(
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 48
      ))
        throw error;
    }
  }
  for (const spec of specs) {
    const collection = connection.collection(
      contractFor(spec.entity).collection,
    );
    collectionName = contractFor(spec.entity).collection;
    indexName = spec.name;
    stage = 'listIndexes';
    const actual = await collection.listIndexes({ maxTimeMS: 5000 }).toArray();
    const present = actual.find((index) => index.name === spec.name);
    if (present) {
      const sameKeys =
        JSON.stringify(present.key) === JSON.stringify(spec.keys);
      const sameUnique = (present.unique === true) === (spec.unique === true);
      const samePartial =
        JSON.stringify(present.partialFilterExpression ?? null) ===
        JSON.stringify(spec.partialFilterExpression ?? null);
      if (!sameKeys || !sameUnique || !samePartial)
        throw new Error('Conflicting index definition');
      continue;
    }
    stage = 'createIndex';
    await collection.createIndex(spec.keys, {
      name: spec.name,
      ...(spec.unique ? { unique: true } : {}),
      ...(spec.partialFilterExpression
        ? { partialFilterExpression: spec.partialFilterExpression }
        : {}),
      maxTimeMS: 30000,
    });
  }
  console.log('Index penitipan siap. Tidak ada data yang dihapus.');
} catch (error) {
  const code =
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (typeof error.code === 'number' || typeof error.code === 'string')
      ? error.code
      : 'UNKNOWN';
  console.error(
    `Setup penitipan gagal (tahap=${stage}, koleksi=${collectionName || '-'}, index=${indexName || '-'}, kode=${code}). Periksa koneksi, izin, definisi index, atau duplikasi data.`,
  );
  process.exitCode = 1;
} finally {
  await connection.close();
}
