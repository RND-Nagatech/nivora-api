import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection, ClientSession } from 'mongoose';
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
import type {
  CreateInspectionDto,
  InspectionListDto,
  ReceiveInspectionReturnDto,
} from './inspections.dto.js';
import {
  businessToday,
  dayOffset,
  expiryDay,
  validateAllocation,
} from './inspections.rules.js';
import { inspectionIndexes } from './inspection-indexes.js';

type Doc = { _id: string; [key: string]: any };
function document(entity: EntityName, input: Record<string, unknown>): Doc {
  const now = new Date();
  return newPhysicalDocument(entity, {
    createdAt: now,
    updatedAt: now,
    ...input,
  }) as Doc;
}
@Injectable()
export class InspectionsRepository {
  private readonly logger = new Logger(InspectionsRepository.name);
  private readonly codes: BusinessCodes;
  private indexesCheckedAt = 0;
  constructor(@InjectConnection() private readonly db: Connection) {
    this.codes = new BusinessCodes(db);
  }
  private collection(entity: EntityName) {
    return this.db.collection<Doc>(contractFor(entity).collection);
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
  async assertIndexes() {
    if (Date.now() - this.indexesCheckedAt < 30000) return;
    try {
      for (const spec of inspectionIndexes) {
        const indexes = await this.collection(spec.entity)
          .listIndexes({ maxTimeMS: 5000 })
          .toArray();
        const actual = indexes.find(
          (i) => JSON.stringify(i.key) === JSON.stringify(spec.keys),
        );
        if (
          !actual ||
          JSON.stringify(actual.key) !== JSON.stringify(spec.keys) ||
          (actual.unique === true) !== (spec.unique === true) ||
          JSON.stringify(actual.partialFilterExpression ?? null) !==
            JSON.stringify(spec.partialFilterExpression ?? null)
        )
          throw new Error('index');
      }
      this.indexesCheckedAt = Date.now();
    } catch {
      this.logger.warn(
        'Index pengecekan belum siap. Jalankan npm run db:inspection-indexes secara manual.',
      );
      throw new Error('INSPECTION_INDEXES_REQUIRED');
    }
  }
  private join(
    entity: EntityName,
    local: string,
    alias: string,
    workspaceId: string,
  ) {
    return {
      $lookup: {
        from: contractFor(entity).collection,
        let: { code: local },
        pipeline: [
          {
            $match: {
              [f(entity, 'workspaceId')]: workspaceId,
              $expr: { $eq: ['$' + f(entity, '_id'), '$$code'] },
            },
          },
        ],
        as: alias,
      },
    };
  }
  private active(workspaceId: string, query: InspectionListDto, today: string) {
    const match: Record<string, unknown> = {
      [f('consignmentItems', 'workspaceId')]: workspaceId,
      [f('consignmentItems', 'status')]: 'active',
      [f('consignmentItems', 'qtyRemainingAtStore')]: { $gt: 0 },
    };
    if (query.storeId) match[f('consignmentItems', 'storeId')] = query.storeId;
    const date = f('consignmentItems', 'expiryDate');
    if (query.expiry === 'tomorrow')
      match[date] = { $gte: dayOffset(today, 1), $lt: dayOffset(today, 2) };
    if (query.expiry === 'today')
      match[date] = { $gte: dayOffset(today, 0), $lt: dayOffset(today, 1) };
    if (query.expiry === 'overdue') match[date] = { $lt: dayOffset(today, 0) };
    return match;
  }
  private batchPipeline(
    workspaceId: string,
    query: InspectionListDto,
    today: string,
    id?: string,
  ): any[] {
    const match = this.active(workspaceId, query, today);
    if (id) match[f('consignmentItems', '_id')] = id;
    const pipeline: any[] = [
      { $match: match },
      this.join(
        'consignments',
        '$' + f('consignmentItems', 'consignmentId'),
        'header',
        workspaceId,
      ),
      { $match: { ['header.' + f('consignments', 'status')]: 'confirmed' } },
      this.join(
        'stores',
        '$' + f('consignmentItems', 'storeId'),
        'store',
        workspaceId,
      ),
      this.join(
        'products',
        '$' + f('consignmentItems', 'productId'),
        'product',
        workspaceId,
      ),
    ];
    if (query.search) {
      const escaped = query.search
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      pipeline.push({
        $match: {
          $or: [
            {
              [f('consignmentItems', 'productNameSnapshot')]: {
                $regex: escaped,
                $options: 'i',
              },
            },
            {
              ['store.' + f('stores', 'name')]: {
                $regex: escaped,
                $options: 'i',
              },
            },
            {
              [f('consignmentItems', 'consignmentId')]: {
                $regex: escaped,
                $options: 'i',
              },
            },
          ],
        },
      });
    }
    return pipeline;
  }
  async stores(workspaceId: string, query: InspectionListDto, today: string) {
    const pipeline = this.batchPipeline(
      workspaceId,
      { ...query, storeId: undefined, expiry: 'all' },
      today,
    );
    pipeline.push(
      {
        $group: {
          _id: '$' + f('consignmentItems', 'storeId'),
          name: {
            $first: { $arrayElemAt: ['$store.' + f('stores', 'name'), 0] },
          },
          batches: { $sum: 1 },
          quantity: {
            $sum: '$' + f('consignmentItems', 'qtyRemainingAtStore'),
          },
          photoProductId: {
            $max: {
              $cond: [
                this.hasProductPhoto(),
                '$' + f('consignmentItems', 'productId'),
                null,
              ],
            },
          },
          photoImage: {
            $first: { $arrayElemAt: ['$store.' + f('stores', 'imageUrl'), 0] },
          },
        },
      },
      { $sort: { name: 1, _id: 1 } },
      {
        $facet: {
          items: [
            { $skip: (query.page - 1) * query.limit },
            { $limit: query.limit },
            {
              $project: {
                _id: 0,
                id: '$_id',
                name: { $ifNull: ['$name', 'Mitra Toko'] },
                batches: 1,
                quantity: 1,
                photoProductId: 1,
                hasPhoto: {
                  $cond: [{ $ifNull: ['$photoImage', ''] }, true, false],
                },
              },
            },
          ],
          count: [{ $count: 'total' }],
        },
      },
    );
    const [r] = await this.collection('consignmentItems')
      .aggregate<any>(pipeline)
      .maxTimeMS(10000)
      .toArray();
    return { items: r?.items ?? [], total: r?.count[0]?.total ?? 0 };
  }
  private hasProductPhoto() {
    return {
      $ne: [
        {
          $ifNull: [
            { $arrayElemAt: ['$product.' + f('products', 'imageUrl'), 0] },
            '',
          ],
        },
        '',
      ],
    };
  }
  private batchProjection() {
    return {
      $project: {
        _id: 0,
        id: '$' + f('consignmentItems', '_id'),
        storeId: '$' + f('consignmentItems', 'storeId'),
        storeName: {
          $ifNull: [
            { $arrayElemAt: ['$store.' + f('stores', 'name'), 0] },
            'Mitra Toko',
          ],
        },
        productId: '$' + f('consignmentItems', 'productId'),
        hasPhoto: this.hasProductPhoto(),
        name: '$' + f('consignmentItems', 'productNameSnapshot'),
        unit: '$' + f('consignmentItems', 'unitSnapshot'),
        available: '$' + f('consignmentItems', 'qtyRemainingAtStore'),
        unitPrice: '$' + f('consignmentItems', 'unitPriceSnapshot'),
        expiryDate: '$' + f('consignmentItems', 'expiryDate'),
        productionDate: '$' + f('consignmentItems', 'productionDate'),
        consignmentId: '$' + f('consignmentItems', 'consignmentId'),
        version: '$' + f('consignmentItems', 'version'),
      },
    };
  }
  async batches(workspaceId: string, query: InspectionListDto, today: string) {
    const pipeline = this.batchPipeline(workspaceId, query, today);
    pipeline.push(
      {
        $sort: {
          [f('consignmentItems', 'expiryDate')]: 1,
          [f('consignmentItems', '_id')]: 1,
        },
      },
      {
        $facet: {
          items: [
            { $skip: (query.page - 1) * query.limit },
            { $limit: query.limit },
            this.batchProjection(),
          ],
          count: [{ $count: 'total' }],
        },
      },
    );
    const [r] = await this.collection('consignmentItems')
      .aggregate<any>(pipeline)
      .maxTimeMS(10000)
      .toArray();
    return { items: r?.items ?? [], total: r?.count[0]?.total ?? 0 };
  }
  async batch(workspaceId: string, id: string, today: string) {
    const pipeline = this.batchPipeline(
      workspaceId,
      { page: 1, limit: 1, expiry: 'all' },
      today,
      id,
    );
    pipeline.push(this.batchProjection(), { $limit: 1 });
    return (
      (
        await this.collection('consignmentItems')
          .aggregate<any>(pipeline)
          .maxTimeMS(5000)
          .toArray()
      )[0] ?? null
    );
  }
  private prior(workspaceId: string, key: string) {
    return this.collection('inspections').findOne(
      {
        [f('inspections', 'workspaceId')]: workspaceId,
        [f('inspections', 'operationKey')]: key,
      },
      { maxTimeMS: 5000 },
    );
  }
  async history(
    workspaceId: string,
    query: { page: number; limit: number; search: string },
  ) {
    const filter: Record<string, unknown> = {
      [f('inspections', 'workspaceId')]: workspaceId,
      [f('inspections', 'status')]: 'confirmed',
    };
    if (query.search) {
      const stores = await this.collection('stores')
        .find(
          {
            [f('stores', 'workspaceId')]: workspaceId,
            [f('stores', 'name')]: {
              $regex: query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
              $options: 'i',
            },
          },
          { maxTimeMS: 5000 },
        )
        .project<Doc>({ [f('stores', '_id')]: 1 })
        .toArray();
      filter[f('inspections', 'storeId')] = {
        $in: stores.map((row) => row[f('stores', '_id')]),
      };
    }
    const [rows, count] = await Promise.all([
      this.collection('inspections')
        .find(filter, { maxTimeMS: 5000 })
        .sort({ [f('inspections', 'inspectionDate')]: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .toArray(),
      this.collection('inspections').countDocuments(filter, {
        maxTimeMS: 5000,
      }),
    ]);
    const ids = rows.map((row) => String(row[f('inspections', '_id')]));
    const storeIds = [
      ...new Set(
        rows.map((row) => String(row[f('inspections', 'storeId')] ?? '')),
      ),
    ].filter(Boolean);
    const itemRows = ids.length
      ? await this.collection('inspectionItems')
          .find(
            {
              [f('inspectionItems', 'workspaceId')]: workspaceId,
              [f('inspectionItems', 'inspectionId')]: { $in: ids },
            },
            { maxTimeMS: 5000 },
          )
          .toArray()
      : [];
    const storeNames = new Map<string, { name: string; hasPhoto: boolean }>();
    if (storeIds.length) {
      for (const row of await this.collection('stores')
        .find(
          {
            [f('stores', 'workspaceId')]: workspaceId,
            [f('stores', '_id')]: { $in: storeIds },
          },
          { maxTimeMS: 5000 },
        )
        .toArray()) {
        storeNames.set(String(row[f('stores', '_id')]), {
          name: String(row[f('stores', 'name')] ?? ''),
          hasPhoto: Boolean(row[f('stores', 'imageUrl')]),
        });
      }
    }
    const totals = new Map<string, { count: number; bill: number }>();
    for (const row of itemRows) {
      const id = String(row[f('inspectionItems', 'inspectionId')]);
      const bill =
        Number(row[f('inspectionItems', 'qtySold')]) *
        Number(row[f('inspectionItems', 'unitPriceSnapshot')]);
      const current = totals.get(id) ?? { count: 0, bill: 0 };
      current.count += 1;
      current.bill += bill;
      totals.set(id, current);
    }
    return {
      items: rows.map((row) => {
        const id = String(row[f('inspections', '_id')]);
        const storeId = String(row[f('inspections', 'storeId')] ?? '');
        const summary = totals.get(id) ?? { count: 0, bill: 0 };
        const store = storeNames.get(storeId);
        return {
          id,
          documentNo: String(
            row[f('inspections', 'inspectionNo')] ||
              row[f('inspections', '_id')],
          ),
          storeId,
          storeName: store?.name ?? '',
          hasPhoto: store?.hasPhoto ?? false,
          inspectionDate: row[f('inspections', 'inspectionDate')],
          itemCount: summary.count,
          totalBill: summary.bill,
        };
      }),
      total: count,
    };
  }
  async receipt(workspaceId: string, inspectionId: string) {
    const header = await this.collection('inspections').findOne(
      {
        [f('inspections', 'workspaceId')]: workspaceId,
        [f('inspections', '_id')]: inspectionId,
        [f('inspections', 'status')]: 'confirmed',
      },
      { maxTimeMS: 5000 },
    );
    if (!header) return null;
    const storeId = String(header[f('inspections', 'storeId')] ?? '');
    const [items, store, workspaceRow] = await Promise.all([
      this.collection('inspectionItems')
        .find(
          {
            [f('inspectionItems', 'workspaceId')]: workspaceId,
            [f('inspectionItems', 'inspectionId')]: inspectionId,
          },
          { maxTimeMS: 5000 },
        )
        .toArray(),
      storeId
        ? this.collection('stores').findOne(
            {
              [f('stores', 'workspaceId')]: workspaceId,
              [f('stores', '_id')]: storeId,
            },
            { maxTimeMS: 5000 },
          )
        : null,
      this.collection('workspaces').findOne(
        { [f('workspaces', '_id')]: workspaceId },
        { maxTimeMS: 5000 },
      ),
    ]);
    const rawProfile = workspaceRow?.[f('workspaces', 'receiptProfile')];
    const receiptProfile = rawProfile
      ? (toLogicalDocument('workspaces', {
          [f('workspaces', 'receiptProfile')]: rawProfile,
        }).receiptProfile as Record<string, string>)
      : undefined;
    const logicalItems = items.map((row) =>
      toLogicalDocument('inspectionItems', row),
    );
    return {
      id: String(header[f('inspections', '_id')]),
      documentNo: String(
        header[f('inspections', 'inspectionNo')] ||
          header[f('inspections', '_id')],
      ),
      storeName: store ? String(store[f('stores', 'name')] ?? '') : '',
      inspectionDate: header[f('inspections', 'inspectionDate')],
      logoImage: workspaceRow?.[f('workspaces', 'logoImage')] ?? null,
      businessName:
        receiptProfile?.displayName ||
        String(workspaceRow?.[f('workspaces', 'businessName')] ?? ''),
      receiptPhone: receiptProfile?.phone ?? null,
      receiptAddress: receiptProfile?.address ?? null,
      receiptFooter: receiptProfile?.footerText ?? null,
      items: logicalItems.map((item) => ({
        productName: String(item.productNameSnapshot ?? ''),
        unit: String(item.unitSnapshot ?? ''),
        qtyBefore: Number(item.qtyAvailableBeforeCheck),
        sold: Number(item.qtySold),
        remainAtStore: Number(item.qtyRemainAtStore),
        returned: Number(item.qtyReturned),
        destroyed: Number(item.qtyDestroyed),
        variance: Number(item.qtyVariance),
        unitPrice: Number(item.unitPriceSnapshot),
        destructionReason: item.destructionReason ?? null,
        notes: item.notes ?? null,
      })),
      totalBill: logicalItems.reduce(
        (sum, item) =>
          sum + Number(item.qtySold) * Number(item.unitPriceSnapshot),
        0,
      ),
    };
  }
  private result(row: Doc) {
    return { id: row[f('inspections', '_id')] as string };
  }
  async create(
    workspaceId: string,
    userId: string,
    input: CreateInspectionDto,
    key: string,
    hash: string,
  ) {
    const existing = await this.prior(workspaceId, key);
    if (existing) {
      if (existing[f('inspections', 'requestHash')] !== hash)
        throw new Error('IDEMPOTENCY_CONFLICT');
      return this.result(existing);
    }
    const id = await this.codes.next('inspections', workspaceId);
    const itemIds = await Promise.all(
      input.items.map(() => this.codes.next('inspectionItems', workspaceId)),
    );
    const settlementId = await this.codes.next('settlements', workspaceId);
    const session = await this.db.startSession();
    try {
      await session.withTransaction(
        async () => {
          const store = await this.collection('stores').findOne(
            {
              [f('stores', 'workspaceId')]: workspaceId,
              [f('stores', '_id')]: input.storeId,
            },
            { session, maxTimeMS: 5000 },
          );
          if (!store) throw new Error('STORE_NOT_FOUND');
          let amount = 0;
          const sources = new Set<string>();
          const billable: string[] = [];
          const now = new Date();
          for (let n = 0; n < input.items.length; n++) {
            const line = input.items[n]!;
            const lineId = itemIds[n]!;
            const batch = await this.collection('consignmentItems').findOne(
              {
                [f('consignmentItems', 'workspaceId')]: workspaceId,
                [f('consignmentItems', 'storeId')]: input.storeId,
                [f('consignmentItems', '_id')]: line.batchId,
                [f('consignmentItems', 'status')]: 'active',
                [f('consignmentItems', 'version')]: line.version,
              },
              { session, maxTimeMS: 5000 },
            );
            if (!batch) throw new Error('BATCH_CHANGED');
            const source = String(
              batch[f('consignmentItems', 'consignmentId')],
            );
            const header = await this.collection('consignments').findOne(
              {
                [f('consignments', 'workspaceId')]: workspaceId,
                [f('consignments', '_id')]: source,
                [f('consignments', 'storeId')]: input.storeId,
                [f('consignments', 'status')]: 'confirmed',
              },
              { session, maxTimeMS: 5000 },
            );
            if (!header) throw new Error('BATCH_CHANGED');
            const available =
              batch[f('consignmentItems', 'qtyRemainingAtStore')];
            const price = batch[f('consignmentItems', 'unitPriceSnapshot')];
            amount += validateAllocation(available, price, line);
            if (!Number.isSafeInteger(amount))
              throw new Error('AMOUNT_OVERFLOW');
            sources.add(source);
            if (line.sold > 0) billable.push(lineId);
            const claimed = await this.collection('consignmentItems').updateOne(
              {
                [f('consignmentItems', 'workspaceId')]: workspaceId,
                [f('consignmentItems', '_id')]: line.batchId,
                [f('consignmentItems', 'version')]: line.version,
                [f('consignmentItems', 'qtyRemainingAtStore')]: available,
              },
              {
                $set: {
                  [f('consignmentItems', 'qtyRemainingAtStore')]:
                    line.remaining,
                  [f('consignmentItems', 'status')]:
                    line.remaining > 0 ? 'active' : 'depleted',
                  [f('consignmentItems', 'updatedAt')]: now,
                },
                $inc: { [f('consignmentItems', 'version')]: 1 },
              },
              { session },
            );
            if (claimed.matchedCount !== 1) throw new Error('BATCH_CHANGED');
            const productId = String(batch[f('consignmentItems', 'productId')]);
            await this.collection('inspectionItems').insertOne(
              document('inspectionItems', {
                _id: lineId,
                workspaceId,
                inspectionId: id,
                consignmentItemId: line.batchId,
                storeId: input.storeId,
                productId,
                qtyAvailableBeforeCheck: available,
                qtySold: line.sold,
                qtyRemainAtStore: line.remaining,
                qtyReturned: line.returned,
                qtyDestroyed: line.destroyed,
                qtyVariance: line.variance,
                unitPriceSnapshot: price,
                productNameSnapshot:
                  batch[f('consignmentItems', 'productNameSnapshot')],
                unitSnapshot: batch[f('consignmentItems', 'unitSnapshot')],
                sourceBatchVersion: line.version,
                ...(line.destructionReason?.trim()
                  ? { destructionReason: line.destructionReason.trim() }
                  : {}),
                ...(line.notes?.trim() ? { notes: line.notes.trim() } : {}),
              }),
              { session },
            );
            for (const [type, qty] of [
              ['sale', line.sold],
              ['return', line.returned],
              ['destruction', line.destroyed],
              ['variance', line.variance],
            ] as const) {
              if (qty > 0)
                await this.ledger(
                  workspaceId,
                  userId,
                  productId,
                  input.storeId,
                  id,
                  key,
                  'store',
                  type,
                  0,
                  qty,
                  lineId + ':' + type,
                  session,
                );
            }
          }
          await this.collection('inspections').insertOne(
            document('inspections', {
              _id: id,
              workspaceId,
              storeId: input.storeId,
              inspectionNo: id,
              inspectionDate: now,
              sourceConsignmentIds: [...sources],
              status: 'confirmed',
              confirmedAt: now,
              createdByUserId: userId,
              operationKey: key,
              requestHash: hash,
              version: 1,
            }),
            { session },
          );
          if (amount > 0)
            await this.collection('settlements').insertOne(
              document('settlements', {
                _id: settlementId,
                workspaceId,
                settlementNo: settlementId,
                storeId: input.storeId,
                inspectionId: id,
                inspectionItemIds: billable,
                totalPayable: amount,
                paidAmount: amount,
                outstandingAmount: 0,
                status: 'paid',
                version: 1,
              }),
              { session },
            );
          await this.audit(
            workspaceId,
            userId,
            id,
            'inspection.confirm',
            key,
            session,
          );
        },
        { maxCommitTimeMS: 10000 },
      );
    } catch (error) {
      const raced = await this.prior(workspaceId, key);
      if (raced) {
        if (raced[f('inspections', 'requestHash')] !== hash)
          throw new Error('IDEMPOTENCY_CONFLICT');
        return this.result(raced);
      }
      throw error;
    } finally {
      await session.endSession();
    }
    return { id };
  }
  private async audit(
    workspaceId: string,
    userId: string,
    id: string,
    action: string,
    key: string,
    session: ClientSession,
  ) {
    await this.collection('activityLogs').insertOne(
      document('activityLogs', {
        workspaceId,
        actorUserId: userId,
        action,
        entityType: 'inspection',
        entityId: id,
        operationKey: key,
      }),
      { session },
    );
  }
  private async ledger(
    workspaceId: string,
    userId: string,
    productId: string,
    storeId: string,
    id: string,
    key: string,
    location: string,
    type: string,
    qtyIn: number,
    qtyOut: number,
    entryKey: string,
    session: ClientSession,
  ) {
    await this.collection('stockMovements').insertOne(
      document('stockMovements', {
        workspaceId,
        productId,
        storeId,
        locationType: location,
        movementType: type,
        qtyIn,
        qtyOut,
        referenceType: 'inspection',
        referenceId: id,
        occurredAt: new Date(),
        actorUserId: userId,
        operationKey: key,
        entryKey,
      }),
      { session },
    );
  }
  async returns(workspaceId: string, query: InspectionListDto, today: string) {
    const i = (key: string) => f('inspectionItems', key);
    const match: Record<string, unknown> = {
      [i('workspaceId')]: workspaceId,
      [i('qtyReturned')]: { $gt: 0 },
      [i('returnReceivedAt')]: { $exists: false },
    };
    if (query.storeId) match[i('storeId')] = query.storeId;
    const rows = await this.collection('inspectionItems')
      .aggregate<any>([
        { $match: match },
        { $sort: { [i('createdAt')]: -1, [i('_id')]: 1 } },
        {
          $facet: {
            items: [
              { $skip: (query.page - 1) * query.limit },
              { $limit: query.limit },
              this.join('stores', '$' + i('storeId'), 'store', workspaceId),
              this.join(
                'consignmentItems',
                '$' + i('consignmentItemId'),
                'batch',
                workspaceId,
              ),
              this.join(
                'products',
                '$' + i('productId'),
                'product',
                workspaceId,
              ),
              {
                $project: {
                  _id: 0,
                  id: '$' + i('_id'),
                  name: '$' + i('productNameSnapshot'),
                  productId: '$' + i('productId'),
                  hasPhoto: this.hasProductPhoto(),
                  unit: '$' + i('unitSnapshot'),
                  quantity: '$' + i('qtyReturned'),
                  inspectionId: '$' + i('inspectionId'),
                  storeName: {
                    $arrayElemAt: ['$store.' + f('stores', 'name'), 0],
                  },
                  expiryDate: {
                    $arrayElemAt: [
                      '$batch.' + f('consignmentItems', 'expiryDate'),
                      0,
                    ],
                  },
                  productionDate: {
                    $arrayElemAt: [
                      '$batch.' + f('consignmentItems', 'productionDate'),
                      0,
                    ],
                  },
                  productExpiry: {
                    $arrayElemAt: [
                      '$product.' + f('products', 'expiryDate'),
                      0,
                    ],
                  },
                  productProduction: {
                    $arrayElemAt: [
                      '$product.' + f('products', 'productionDate'),
                      0,
                    ],
                  },
                  productStatus: {
                    $arrayElemAt: ['$product.' + f('products', 'status'), 0],
                  },
                },
              },
            ],
            count: [{ $count: 'total' }],
          },
        },
      ])
      .maxTimeMS(10000)
      .toArray();
    return {
      items: (rows[0]?.items ?? []).map((r: any) => ({
        id: r.id,
        name: r.name,
        productId: r.productId,
        hasPhoto: r.hasPhoto === true,
        unit: r.unit,
        quantity: r.quantity,
        inspectionId: r.inspectionId,
        storeName: r.storeName ?? 'Mitra Toko',
        expiryDate: r.expiryDate,
        canRestock:
          r.expiryDate instanceof Date &&
          expiryDay(r.expiryDate) >= today &&
          r.productStatus === 'active' &&
          r.productExpiry?.getTime() === r.expiryDate?.getTime() &&
          r.productProduction?.getTime() === r.productionDate?.getTime(),
      })),
      total: rows[0]?.count[0]?.total ?? 0,
    };
  }
  async receive(
    workspaceId: string,
    timezone: string,
    userId: string,
    id: string,
    input: ReceiveInspectionReturnDto,
  ) {
    const session = await this.db.startSession();
    try {
      await session.withTransaction(
        async () => {
          const i = (k: string) => f('inspectionItems', k);
          const row = await this.collection('inspectionItems').findOne(
            {
              [i('workspaceId')]: workspaceId,
              [i('_id')]: id,
              [i('qtyReturned')]: { $gt: 0 },
            },
            { session, maxTimeMS: 5000 },
          );
          if (!row) throw new Error('RETURN_NOT_FOUND');
          if (row[i('returnReceivedAt')]) {
            if (
              row[i('returnDisposition')] !== input.disposition ||
              (input.disposition === 'discard' &&
                (row[i('returnDisposalReason')] ?? '') !==
                  (input.reason?.trim() ?? ''))
            )
              throw new Error('RETURN_ALREADY_RECEIVED');
            return;
          }
          const qty = row[i('qtyReturned')];
          if (!Number.isSafeInteger(qty) || qty < 1)
            throw new Error('INVALID_BATCH');
          const productId = String(row[i('productId')]);
          const storeId = String(row[i('storeId')]);
          const inspectionId = String(row[i('inspectionId')]);
          const key = 'return:' + id;
          if (input.disposition === 'restock') {
            const batch = await this.collection('consignmentItems').findOne(
              {
                [f('consignmentItems', 'workspaceId')]: workspaceId,
                [f('consignmentItems', '_id')]: row[i('consignmentItemId')],
              },
              { session, maxTimeMS: 5000 },
            );
            if (
              !batch ||
              expiryDay(batch[f('consignmentItems', 'expiryDate')]) <
                businessToday(timezone)
            )
              throw new Error('RETURN_NOT_SELLABLE');
            const product = await this.collection('products').updateOne(
              {
                [f('products', 'workspaceId')]: workspaceId,
                [f('products', '_id')]: productId,
                [f('products', 'status')]: 'active',
                [f('products', 'expiryDate')]:
                  batch[f('consignmentItems', 'expiryDate')],
                [f('products', 'productionDate')]:
                  batch[f('consignmentItems', 'productionDate')],
                [f('products', 'ownerAvailableQty')]: {
                  $lte: Number.MAX_SAFE_INTEGER - qty,
                },
              },
              {
                $inc: {
                  [f('products', 'ownerAvailableQty')]: qty,
                  [f('products', 'version')]: 1,
                },
                $set: { [f('products', 'updatedAt')]: new Date() },
              },
              { session },
            );
            if (product.matchedCount !== 1)
              throw new Error('RETURN_NOT_SELLABLE');
          } else if (!input.reason?.trim())
            throw new Error('DESTRUCTION_REASON_REQUIRED');
          const claim = await this.collection('inspectionItems').updateOne(
            {
              [i('workspaceId')]: workspaceId,
              [i('_id')]: id,
              [i('returnReceivedAt')]: { $exists: false },
            },
            {
              $set: {
                [i('returnReceivedAt')]: new Date(),
                [i('returnReceivedByUserId')]: userId,
                [i('returnDisposition')]: input.disposition,
                [i('updatedAt')]: new Date(),
                ...(input.disposition === 'discard'
                  ? {
                      [i('returnDisposalReason')]: input.reason!.trim(),
                      [i('returnDisposedQty')]: qty,
                    }
                  : {}),
              },
            },
            { session },
          );
          if (claim.matchedCount !== 1)
            throw new Error('RETURN_ALREADY_RECEIVED');
          await this.ledger(
            workspaceId,
            userId,
            productId,
            storeId,
            inspectionId,
            key,
            'owner',
            'return',
            qty,
            0,
            id + ':in',
            session,
          );
          if (input.disposition === 'discard')
            await this.ledger(
              workspaceId,
              userId,
              productId,
              storeId,
              inspectionId,
              key,
              'owner',
              'destruction',
              0,
              qty,
              id + ':out',
              session,
            );
          await this.audit(
            workspaceId,
            userId,
            id,
            'inspection.return.' + input.disposition,
            key,
            session,
          );
        },
        { maxCommitTimeMS: 10000 },
      );
    } finally {
      await session.endSession();
    }
    return { id };
  }
}
