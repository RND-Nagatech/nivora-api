import { createConnection } from 'mongoose';
import { validateEnvironment } from '../config/environment.js';
import { contractFor } from '../database/persistence/collection-contracts.js';
import { physicalField as f } from '../database/persistence/document-mapper.js';

// Explicit maintenance command. No collection or index is dropped.
const env = validateEnvironment(process.env);
const connection = createConnection(env.MONGODB_URI, {
  autoIndex: false,
  autoCreate: false,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 10000,
});
try {
  await connection.asPromise();
  const devices = connection.collection(contractFor('pushDevices').collection);
  await devices.createIndex(
    { [f('pushDevices', 'userId')]: 1, [f('pushDevices', 'sessionId')]: 1 },
    { name: 'push_user_session', maxTimeMS: 30000 },
  );
  await devices.createIndex(
    { [f('pushDevices', 'expiresAt')]: 1 },
    { name: 'push_expiry_ttl', expireAfterSeconds: 0, maxTimeMS: 30000 },
  );
  console.log('Index registrasi push siap.');
} catch {
  console.error(
    'Setup index push gagal. Periksa koneksi, izin, dan konflik index.',
  );
  process.exitCode = 1;
} finally {
  await connection.close();
}
