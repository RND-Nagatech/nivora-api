import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { BusinessCodes } from '../../database/persistence/business-codes.js';
import {
  contractFor,
  type EntityName,
} from '../../database/persistence/collection-contracts.js';
import {
  newPhysicalDocument,
  physicalField as f,
  toLogicalDocument,
} from '../../database/persistence/document-mapper.js';
import { storePaymentIndexes } from './store-payment-indexes.js';
import type {
  RecordStorePaymentDto,
  StorePaymentListDto,
} from './store-payments.dto.js';

@Injectable()
export class StorePaymentsRepository {
  private readonly codes: BusinessCodes;
  private indexesCheckedAt = 0;
  constructor(@InjectConnection() private readonly db: Connection) {
    this.codes = new BusinessCodes(db);
  }
  private collection(entity: EntityName) {
    return this.db.collection(contractFor(entity).collection);
  }
  async workspace(userId: string) {
    const row = await this.collection('workspaces').findOne(
      { [f('workspaces', 'ownerUserId')]: userId },
      { maxTimeMS: 5000 },
    );
    return row
      ? {
          id: String(row[f('workspaces', '_id')]),
          timezone: String(row[f('workspaces', 'timezone')] || 'Asia/Jakarta'),
        }
      : null;
  }
  private async assertIndexes() {
    if (Date.now() - this.indexesCheckedAt < 30000) return;
    try {
      const indexes = await this.collection('storePayments')
        .listIndexes({ maxTimeMS: 5000 })
        .toArray();
      for (const spec of storePaymentIndexes) {
        const actual = indexes.find(
          (i) => JSON.stringify(i.key) === JSON.stringify(spec.keys),
        );
        if (
          !actual ||
          JSON.stringify(actual.key) !== JSON.stringify(spec.keys) ||
          (actual.unique === true) !==
            ('unique' in spec && spec.unique === true) ||
          JSON.stringify(actual.partialFilterExpression ?? null) !==
            JSON.stringify(
              'partialFilterExpression' in spec
                ? spec.partialFilterExpression
                : null,
            )
        )
          throw new Error('index');
      }
      this.indexesCheckedAt = Date.now();
    } catch {
      throw new ServiceUnavailableException({
        code: 'STORE_PAYMENT_INDEXES_REQUIRED',
      });
    }
  }
  private settlementProjection() {
    const s = (key: string) => f('settlements', key);
    return {
      $project: {
        _id: 0,
        id: '$' + s('_id'),
        storeId: '$' + s('storeId'),
        inspectionId: '$' + s('inspectionId'),
        createdAt: '$' + s('createdAt'),
        amount: '$' + s('totalPayable'),
        paid: '$' + s('paidAmount'),
        outstanding: '$' + s('outstandingAmount'),
        status: '$' + s('status'),
        storeName: {
          $ifNull: [
            { $arrayElemAt: ['$store.' + f('stores', 'name'), 0] },
            'Mitra Toko',
          ],
        },
      },
    };
  }
  private joinStore(workspaceId: string) {
    return {
      $lookup: {
        from: contractFor('stores').collection,
        let: { id: '$' + f('settlements', 'storeId') },
        pipeline: [
          {
            $match: {
              [f('stores', 'workspaceId')]: workspaceId,
              $expr: { $eq: ['$' + f('stores', '_id'), '$$id'] },
            },
          },
        ],
        as: 'store',
      },
    };
  }
  async list(
    workspaceId: string,
    query: StorePaymentListDto,
    range?: { from: Date; to: Date },
  ) {
    const s = (key: string) => f('settlements', key);
    const match: Record<string, unknown> = {
      [s('workspaceId')]: workspaceId,
      [s('status')]:
        query.status === 'all'
          ? { $in: ['unpaid', 'partial', 'paid'] }
          : query.status,
      ...(range
        ? { [s('createdAt')]: { $gte: range.from, $lt: range.to } }
        : {}),
    };
    const [row] = await this.collection('settlements')
      .aggregate([
        { $match: match },
        { $sort: { [s('createdAt')]: -1, [s('_id')]: -1 } },
        {
          $facet: {
            items: [
              { $skip: (query.page - 1) * query.limit },
              { $limit: query.limit },
              this.joinStore(workspaceId),
              this.settlementProjection(),
            ],
            count: [{ $count: 'total' }],
            totals: [
              {
                $group: {
                  _id: null,
                  outstanding: { $sum: '$' + s('outstandingAmount') },
                },
              },
            ],
          },
        },
      ])
      .maxTimeMS(10000)
      .toArray();
    return {
      items: row?.items ?? [],
      total: row?.count?.[0]?.total ?? 0,
      outstanding: row?.totals?.[0]?.outstanding ?? 0,
      page: query.page,
    };
  }
  async detail(workspaceId: string, id: string) {
    const [row] = await this.collection('settlements')
      .aggregate([
        {
          $match: {
            [f('settlements', 'workspaceId')]: workspaceId,
            [f('settlements', '_id')]: id,
            [f('settlements', 'status')]: {
              $in: ['unpaid', 'partial', 'paid'],
            },
          },
        },
        this.joinStore(workspaceId),
        this.settlementProjection(),
      ])
      .maxTimeMS(5000)
      .toArray();
    if (!row) return null;
    const p = (key: string) => f('storePayments', key);
    const filter = {
      [p('workspaceId')]: workspaceId,
      [p('settlementId')]: id,
      [p('status')]: 'recorded',
    };
    const [payments, total] = await Promise.all([
      this.collection('storePayments')
        .find(filter)
        .sort({ [p('paidAt')]: -1 })
        .limit(100)
        .maxTimeMS(5000)
        .toArray(),
      this.collection('storePayments').countDocuments(filter, {
        maxTimeMS: 5000,
      }),
    ]);
    return {
      ...row,
      payments: payments.map((v) => {
        const p = toLogicalDocument('storePayments', v);
        return {
          id: p._id,
          amount: p.amount,
          method: p.method,
          reference: p.reference,
          paidAt: p.paidAt,
        };
      }),
      paymentCount: total,
    };
  }
  private async prior(
    workspaceId: string,
    key: string,
    session?: ClientSession,
  ) {
    return this.collection('storePayments').findOne(
      {
        [f('storePayments', 'workspaceId')]: workspaceId,
        [f('storePayments', 'operationKey')]: key,
      },
      { session, maxTimeMS: 5000 },
    );
  }
  async record(
    workspaceId: string,
    userId: string,
    input: RecordStorePaymentDto,
    key: string,
    hash: string,
    paidAt: Date,
  ) {
    await this.assertIndexes();
    const paymentId = await this.codes.next('storePayments', workspaceId);
    const session = await this.db.startSession();
    let result = paymentId;
    try {
      await session.withTransaction(
        async () => {
          const existing = await this.prior(workspaceId, key, session);
          if (existing) {
            if (existing[f('storePayments', 'requestHash')] !== hash)
              throw new Error('IDEMPOTENCY_CONFLICT');
            result = String(existing[f('storePayments', '_id')]);
            return;
          }
          const s = (key: string) => f('settlements', key);
          const filter = {
            [s('workspaceId')]: workspaceId,
            [s('_id')]: input.settlementId,
          };
          const settlement = await this.collection('settlements').findOne(
            filter,
            { session, maxTimeMS: 5000 },
          );
          if (
            !settlement ||
            !['unpaid', 'partial'].includes(String(settlement[s('status')]))
          )
            throw new Error('SETTLEMENT_UNAVAILABLE');
          const balance = Number(settlement[s('outstandingAmount')]);
          const paid = Number(settlement[s('paidAmount')]);
          if (
            !Number.isSafeInteger(balance) ||
            !Number.isSafeInteger(paid) ||
            input.amount > balance ||
            !Number.isSafeInteger(paid + input.amount)
          )
            throw new Error('PAYMENT_EXCEEDS_BALANCE');
          const remaining = balance - input.amount;
          const changed = await this.collection('settlements').updateOne(
            {
              ...filter,
              [s('version')]: settlement[s('version')],
              [s('outstandingAmount')]: balance,
            },
            {
              $set: {
                [s('paidAmount')]: paid + input.amount,
                [s('outstandingAmount')]: remaining,
                [s('status')]: remaining === 0 ? 'paid' : 'partial',
                [s('updatedAt')]: new Date(),
              },
              $inc: { [s('version')]: 1 },
            },
            { session },
          );
          if (changed.modifiedCount !== 1)
            throw new Error('SETTLEMENT_CHANGED');
          const now = new Date();
          await this.collection('storePayments').insertOne(
            newPhysicalDocument('storePayments', {
              _id: paymentId,
              workspaceId,
              settlementId: input.settlementId,
              amount: input.amount,
              method: input.method,
              reference: input.reference?.trim() || undefined,
              paidAt,
              recordedByUserId: userId,
              status: 'recorded',
              operationKey: key,
              requestHash: hash,
              createdAt: now,
              updatedAt: now,
            }),
            { session },
          );
          await this.collection('activityLogs').insertOne(
            newPhysicalDocument('activityLogs', {
              workspaceId,
              actorUserId: userId,
              action: 'store_payment.record',
              entityType: 'storePayment',
              entityId: paymentId,
              operationKey: key,
              createdAt: now,
              updatedAt: now,
            }),
            { session },
          );
          result = paymentId;
        },
        { maxCommitTimeMS: 10000 },
      );
    } catch (error) {
      // A committed retry may race another request using the same key.
      const existing = await this.prior(workspaceId, key);
      if (!existing) throw error;
      if (existing[f('storePayments', 'requestHash')] !== hash)
        throw new Error('IDEMPOTENCY_CONFLICT');
      result = String(existing[f('storePayments', '_id')]);
    } finally {
      await session.endSession();
    }
    return { id: result };
  }
}
