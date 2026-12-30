import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { ClientSession, Connection } from 'mongoose';
import { contractFor } from '../../database/persistence/collection-contracts.js';
import {
  physicalField as f,
  toLogicalDocument,
} from '../../database/persistence/document-mapper.js';
import { subscriptionAccess } from './subscription-policy.js';

export type QuotaKind = 'stores' | 'products' | 'consignments';
export async function assertSubscriptionQuota(
  connection: Connection,
  workspaceId: string,
  kind: QuotaKind,
  session: ClientSession,
) {
  const collection = (
    entity: 'subscriptions' | 'subscriptionPlans' | QuotaKind,
  ) => connection.collection(contractFor(entity).collection);
  // A write to the single subscription serializes competing quota checks in the
  // same transaction as the resource insert. MongoDB retries write conflicts.
  const locked = await collection('subscriptions').findOneAndUpdate(
    { [f('subscriptions', 'workspaceId')]: workspaceId },
    { $inc: { [f('subscriptions', 'usageVersion')]: 1 } },
    { session, returnDocument: 'after' },
  );
  if (!locked)
    throw new ServiceUnavailableException({ code: 'SUBSCRIPTION_NOT_READY' });
  const subscription = toLogicalDocument('subscriptions', locked);
  if (!subscriptionAccess(subscription).allowed)
    throw new HttpException(
      {
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'Pilih paket untuk melanjutkan.',
      },
      402,
    );
  const planRow = await collection('subscriptionPlans').findOne(
    { [f('subscriptionPlans', '_id')]: String(subscription.planCode) },
    { session },
  );
  if (!planRow)
    throw new ServiceUnavailableException({
      code: 'SUBSCRIPTION_SETUP_REQUIRED',
    });
  const plan = toLogicalDocument('subscriptionPlans', planRow);
  const limits = plan.limits as Record<string, unknown>;
  const limit =
    kind === 'stores'
      ? limits.activeStores
      : kind === 'products'
        ? limits.activeProducts
        : limits.newConsignmentsPerMonth;
  if (limit == null) return;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0)
    throw new ServiceUnavailableException({
      code: 'SUBSCRIPTION_SETUP_REQUIRED',
    });
  const filter: Record<string, unknown> = {
    [f(kind, 'workspaceId')]: workspaceId,
  };
  if (kind === 'consignments') {
    // Calendar month in the workspace default timezone (Asia/Jakarta).
    const now = new Date(Date.now() + 7 * 3600000);
    const from = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 7 * 3600000,
    );
    const to = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - 7 * 3600000,
    );
    filter[f(kind, 'createdAt')] = { $gte: from, $lt: to };
  } else filter[f(kind, 'status')] = 'active';
  const count = await collection(kind).countDocuments(filter, {
    session,
    maxTimeMS: 5000,
  });
  if (count >= limit)
    throw new HttpException(
      {
        code: 'PLAN_QUOTA_EXCEEDED',
        message:
          'Batas penggunaan paket tercapai. Arsipkan data atau pilih paket lain.',
      },
      402,
    );
}
