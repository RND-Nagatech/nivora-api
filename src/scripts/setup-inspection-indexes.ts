import { createConnection } from 'mongoose';
import { validateEnvironment } from '../config/environment.js';
import { contractFor } from '../database/persistence/collection-contracts.js';
import { inspectionIndexes } from '../modules/inspections/inspection-indexes.js';
const env = validateEnvironment(process.env);
const connection = createConnection(env.MONGODB_URI, {
  autoCreate: false,
  autoIndex: false,
  serverSelectionTimeoutMS: 5000,
});
let stage = 'connect';
try {
  await connection.asPromise();
  for (const entity of [
    ...new Set([
      ...inspectionIndexes.map((s) => s.entity),
      'activityLogs',
    ] as const),
  ]) {
    stage = contractFor(entity).collection;
    try {
      await connection.db!.createCollection(stage);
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
  for (const spec of inspectionIndexes) {
    stage = spec.name;
    const existing = await connection
      .collection(contractFor(spec.entity).collection)
      .listIndexes({ maxTimeMS: 5000 })
      .toArray();
    const equivalent = existing.find(
      (i) => JSON.stringify(i.key) === JSON.stringify(spec.keys),
    );
    if (equivalent) {
      if (
        (equivalent.unique === true) !== (spec.unique === true) ||
        JSON.stringify(equivalent.partialFilterExpression ?? null) !==
          JSON.stringify(spec.partialFilterExpression ?? null)
      )
        throw new Error('Conflicting index');
      continue;
    }
    await connection
      .collection(contractFor(spec.entity).collection)
      .createIndex(spec.keys, {
        name: spec.name,
        ...(spec.unique ? { unique: true } : {}),
        ...(spec.partialFilterExpression
          ? { partialFilterExpression: spec.partialFilterExpression }
          : {}),
        maxTimeMS: 30000,
      });
  }
  console.log('Index pengecekan siap. Tidak ada data yang dihapus.');
} catch {
  console.error(
    'Setup pengecekan gagal pada ' +
      stage +
      '. Periksa koneksi, izin, index, atau duplikasi data. Tidak ada data yang dihapus.',
  );
  process.exitCode = 1;
} finally {
  await connection.close();
}
