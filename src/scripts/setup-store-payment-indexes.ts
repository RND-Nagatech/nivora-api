import { createConnection } from 'mongoose';
import { validateEnvironment } from '../config/environment.js';
import { contractFor } from '../database/persistence/collection-contracts.js';
import { storePaymentIndexes } from '../modules/store-payments/store-payment-indexes.js';

const env = validateEnvironment(process.env);
const connection = createConnection(env.MONGODB_URI, {
  autoCreate: false,
  autoIndex: false,
  serverSelectionTimeoutMS: 5000,
});
let stage = 'connect';
try {
  await connection.asPromise();
  const name = contractFor('storePayments').collection;
  stage = 'createCollection';
  try {
    await connection.db!.createCollection(name);
  } catch (error) {
    if (!(
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 48
    ))
      throw error;
  }
  const collection = connection.collection(name);
  for (const spec of storePaymentIndexes) {
    stage = spec.name;
    const indexes = await collection.listIndexes({ maxTimeMS: 5000 }).toArray();
    const sameName = indexes.find((i) => i.name === spec.name);
    const equivalent = indexes.find(
      (i) => JSON.stringify(i.key) === JSON.stringify(spec.keys),
    );
    const existing = sameName ?? equivalent;
    const partial =
      'partialFilterExpression' in spec
        ? spec.partialFilterExpression
        : undefined;
    if (existing) {
      if (
        JSON.stringify(existing.key) !== JSON.stringify(spec.keys) ||
        (existing.unique === true) !==
          ('unique' in spec && spec.unique === true) ||
        JSON.stringify(existing.partialFilterExpression ?? null) !==
          JSON.stringify(partial ?? null)
      )
        throw new Error('Conflicting index');
      continue;
    }
    await collection.createIndex(spec.keys, {
      name: spec.name,
      ...('unique' in spec ? { unique: spec.unique } : {}),
      ...(partial ? { partialFilterExpression: partial } : {}),
      maxTimeMS: 30000,
    });
  }
  console.log('Index pembayaran toko siap. Tidak ada data yang dihapus.');
} catch {
  console.error(
    'Setup index pembayaran toko gagal pada ' +
      stage +
      '. Periksa koneksi, izin, atau konflik index.',
  );
  process.exitCode = 1;
} finally {
  await connection.close();
}
