import { createConnection } from 'mongoose';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contractFor } from '../database/persistence/collection-contracts.js';
import { physicalField as f } from '../database/persistence/document-mapper.js';
import { validateEnvironment } from '../config/environment.js';
import { FirebaseAdminService } from '../integrations/firebase/firebase-admin.service.js';
import { mediaKey } from '../integrations/firebase/media-key.js';

// Explicit maintenance only. Never deletes local files or overwrites cloud objects.
const apply = process.argv.includes('--apply');
const env = validateEnvironment(process.env);
const connection = createConnection(env.MONGODB_URI, {
  autoIndex: false,
  autoCreate: false,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 10000,
});
const directory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../uploads/products',
);
let found = 0,
  copied = 0,
  skipped = 0,
  failed = 0;
try {
  if (apply && process.env.MEDIA_STORAGE_DRIVER !== 'firebase')
    throw new Error('Firebase storage must be configured for --apply.');
  const bucket = apply ? new FirebaseAdminService().bucket() : undefined;
  await connection.asPromise();
  const cursor = connection
    .collection(contractFor('products').collection)
    .find(
      {},
      {
        projection: {
          [f('products', 'workspaceId')]: 1,
          [f('products', 'imageUrl')]: 1,
        },
      },
    )
    .maxTimeMS(30000);
  for await (const row of cursor) {
    const workspace = row[f('products', 'workspaceId')];
    const filename = row[f('products', 'imageUrl')];
    if (!filename) continue;
    if (
      typeof workspace !== 'string' ||
      !/^[A-Za-z0-9_-]{1,120}$/.test(workspace) ||
      typeof filename !== 'string' ||
      !/^[0-9a-f-]{36}\.(png|jpg)$/.test(filename)
    ) {
      failed++;
      continue;
    }
    found++;
    try {
      const bytes = await readFile(join(directory, filename));
      if (!bucket) continue;
      const object = bucket.file(mediaKey('products', workspace, filename));
      const [exists] = await object.exists();
      if (exists) {
        skipped++;
        continue;
      }
      await object.save(bytes, {
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: {
          contentType: filename.endsWith('.png') ? 'image/png' : 'image/jpeg',
          cacheControl: 'private, no-store',
        },
      });
      copied++;
    } catch {
      failed++;
    }
  }
  console.log(
    JSON.stringify({
      mode: apply ? 'apply' : 'dry-run',
      found,
      copied,
      skipped,
      failed,
    }),
  );
  if (failed) process.exitCode = 1;
} catch {
  console.error(
    'Migrasi media gagal. Periksa konfigurasi, koneksi dan izin. Tidak ada file lokal yang dihapus.',
  );
  process.exitCode = 1;
} finally {
  await connection.close();
}
