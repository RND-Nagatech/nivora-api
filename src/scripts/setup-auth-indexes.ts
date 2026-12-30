import { createConnection } from 'mongoose';
import {
  AUTH_USER,
  AUTH_SESSION,
  userSchema,
  sessionSchema,
} from '../modules/auth/auth.schemas.js';
import { RESET_CHALLENGE, resetSchema } from '../modules/auth/reset.schemas.js';
import { validateEnvironment } from '../config/environment.js';
import {
  authIndexFailure,
  type AuthIndexStage,
} from './auth-index-diagnostic.js';

// Explicit maintenance command; never imported/called by application startup.
const env = validateEnvironment(process.env);
const connection = createConnection(env.MONGODB_URI, {
  autoIndex: false,
  autoCreate: false,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 10000,
});
let stage: AuthIndexStage = 'connect';
let collectionName: string | undefined;
let indexName: string | undefined;
try {
  await connection.asPromise();
  for (const [name, schema] of [
    [AUTH_USER, userSchema],
    [AUTH_SESSION, sessionSchema],
    [RESET_CHALLENGE, resetSchema],
  ] as const) {
    const model = connection.model(name, schema);
    collectionName = schema.get('collection') as string;
    indexName = undefined;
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
            (options.expireAfterSeconds === undefined ||
              index.expireAfterSeconds === options.expireAfterSeconds) &&
            JSON.stringify(index.partialFilterExpression) ===
              JSON.stringify(options.partialFilterExpression),
        )
      )
        continue;
      stage = 'createIndex';
      indexName = options.name ?? Object.keys(keys).join('_');
      const specification: Record<string, 1 | -1> = {};
      for (const [field, direction] of Object.entries(keys)) {
        if (direction !== 1 && direction !== -1)
          throw new Error('Unsupported auth index');
        specification[field] = direction;
      }
      await model.collection.createIndex(specification, {
        ...(options.name ? { name: options.name } : {}),
        ...(options.unique ? { unique: true } : {}),
        ...(options.expireAfterSeconds !== undefined
          ? { expireAfterSeconds: options.expireAfterSeconds }
          : {}),
        ...(options.partialFilterExpression
          ? { partialFilterExpression: options.partialFilterExpression }
          : {}),
        maxTimeMS: 30_000,
      });
    }
  }
  console.log(
    'Auth collections/indexes siap. Tidak ada index atau data yang dihapus.',
  );
} catch (error) {
  console.error(authIndexFailure(stage, collectionName, indexName, error));
  process.exitCode = 1;
} finally {
  await connection.close();
}
