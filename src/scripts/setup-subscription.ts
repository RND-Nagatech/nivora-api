import { createConnection } from 'mongoose';
import { validateEnvironment } from '../config/environment.js';
import { BusinessCodes } from '../database/persistence/business-codes.js';
import { contractFor } from '../database/persistence/collection-contracts.js';
import {
  physicalField as f,
  newPhysicalDocument,
} from '../database/persistence/document-mapper.js';
import { planDefaults } from '../modules/subscriptions/subscription-policy.js';

const env = validateEnvironment(process.env);
const connection = createConnection(env.MONGODB_URI, {
  autoIndex: false,
  autoCreate: false,
  serverSelectionTimeoutMS: 5000,
});
try {
  await connection.asPromise();
  const collection = (
    entity:
      | 'subscriptionPlans'
      | 'subscriptions'
      | 'subscriptionInvoices'
      | 'subscriptionPayments',
  ) => connection.collection(contractFor(entity).collection);
  await collection('subscriptionPlans').createIndex(
    { [f('subscriptionPlans', '_id')]: 1 },
    { unique: true },
  );
  await collection('subscriptionPlans').createIndex(
    { [f('subscriptionPlans', 'planKey')]: 1 },
    { unique: true },
  );
  await collection('subscriptions').createIndex(
    { [f('subscriptions', 'workspaceId')]: 1 },
    { unique: true },
  );
  await collection('subscriptionInvoices').createIndex(
    { [f('subscriptionInvoices', '_id')]: 1 },
    { unique: true },
  );
  await collection('subscriptionInvoices').createIndex(
    {
      [f('subscriptionInvoices', 'workspaceId')]: 1,
      [f('subscriptionInvoices', 'operationKey')]: 1,
    },
    {
      unique: true,
      partialFilterExpression: {
        [f('subscriptionInvoices', 'operationKey')]: { $type: 'string' },
      },
    },
  );
  await collection('subscriptionPayments').createIndex(
    { [f('subscriptionPayments', '_id')]: 1 },
    { unique: true },
  );
  await collection('subscriptionInvoices').createIndex(
    { [f('subscriptionInvoices', 'workspaceId')]: 1 },
    {
      unique: true,
      name: 'one_open_subscription_invoice',
      partialFilterExpression: {
        [f('subscriptionInvoices', 'status')]: { $in: ['creating', 'pending'] },
      },
    },
  );
  await collection('subscriptionPayments').createIndex(
    {
      [f('subscriptionPayments', 'provider')]: 1,
      [f('subscriptionPayments', 'merchantAccountId')]: 1,
      [f('subscriptionPayments', 'providerReference')]: 1,
    },
    { unique: true },
  );
  const codes = new BusinessCodes(connection);
  for (const plan of planDefaults) {
    const filter = { [f('subscriptionPlans', 'planKey')]: plan.planKey };
    const existing = await collection('subscriptionPlans').findOne(filter);
    if (!existing) {
      const code = await codes.next('subscriptionPlans');
      // $setOnInsert preserves any commercial configuration already edited by the operator.
      const doc = newPhysicalDocument('subscriptionPlans', {
        ...plan,
        limits: { ...plan.limits },
        entitlements: [...plan.entitlements],
        _id: code,
        isActive: true,
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await collection('subscriptionPlans').updateOne(
        filter,
        { $setOnInsert: doc },
        { upsert: true },
      );
      continue;
    }
    // Lengkapi hak fitur bawaan yang belum tercatat pada paket yang sudah
    // ada tanpa mengubah konfigurasi komersial (harga/kuota) operator.
    const current = (existing[f('subscriptionPlans', 'entitlements')] ??
      []) as string[];
    const missing = plan.entitlements.filter((key) => !current.includes(key));
    if (missing.length > 0) {
      await collection('subscriptionPlans').updateOne(filter, {
        $addToSet: {
          [f('subscriptionPlans', 'entitlements')]: { $each: missing },
        },
        $set: { [f('subscriptionPlans', 'updatedAt')]: new Date() },
      });
    }
  }
  console.log(
    'Katalog dan index langganan siap. Data paket yang sudah ada dipertahankan.',
  );
} catch {
  console.error(
    'Setup langganan gagal. Periksa koneksi, izin dan konflik index. Tidak ada data yang dihapus.',
  );
  process.exitCode = 1;
} finally {
  await connection.close();
}
