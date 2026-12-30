import { createConnection } from 'mongoose';
import { validateEnvironment } from '../config/environment.js';
import {
  PRODUCT,
  productSchema,
  STOCK_MOVEMENT,
  stockMovementSchema,
  WORKSPACE,
  workspaceSchema,
} from '../modules/products/products.schemas.js';

// Manual maintenance command; never invoked during API startup.
const env = validateEnvironment(process.env);
const connection = createConnection(env.MONGODB_URI, {
  autoIndex: false,
  autoCreate: false,
  serverSelectionTimeoutMS: 5000,
});
let stage = 'connect';
let collectionName = '';
let indexName = '';
try {
  await connection.asPromise();
  for (const [name, schema] of [
    [WORKSPACE, workspaceSchema],
    [PRODUCT, productSchema],
    [STOCK_MOVEMENT, stockMovementSchema],
  ] as const) {
    const model = connection.model(name, schema);
    collectionName = schema.get('collection') as string;
    indexName = '';
    stage = 'createCollection';
    try {
      await model.createCollection();
    } catch (error) {
      if (!(
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 48
      ))
        throw error;
    }
    stage = 'listIndexes';
    const actual = await model.collection
      .listIndexes({ maxTimeMS: 5000 })
      .toArray();
    for (const [keys, options] of schema.indexes()) {
      if (
        actual.some(
          (index) =>
            JSON.stringify(index.key) === JSON.stringify(keys) &&
            (!options.unique || index.unique === true) &&
            JSON.stringify(index.partialFilterExpression) ===
              JSON.stringify(options.partialFilterExpression),
        )
      )
        continue;
      const spec: Record<string, 1 | -1> = {};
      stage = 'createIndex';
      indexName = options.name ?? Object.keys(keys).join('_');
      for (const [field, direction] of Object.entries(keys)) {
        if (direction !== 1 && direction !== -1)
          throw new Error('Catalog index direction invalid');
        spec[field] = direction;
      }
      await model.collection.createIndex(spec, {
        ...(options.name ? { name: options.name } : {}),
        ...(options.unique ? { unique: true } : {}),
        ...(options.partialFilterExpression
          ? { partialFilterExpression: options.partialFilterExpression }
          : {}),
        maxTimeMS: 30000,
      });
    }
  }
  console.log('Catalog collections/indexes siap. Tidak ada data yang dihapus.');
} catch (error) {
  const code =
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (typeof error.code === 'number' || typeof error.code === 'string')
      ? error.code
      : 'UNKNOWN';
  console.error(
    `Setup katalog gagal (tahap=${stage}, koleksi=${collectionName || '-'}, index=${indexName || '-'}, kode=${code}). Periksa koneksi, izin, index yang bertentangan atau duplikasi data.`,
  );
  process.exitCode = 1;
} finally {
  await connection.close();
}
