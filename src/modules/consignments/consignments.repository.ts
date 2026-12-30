import { assertSubscriptionQuota } from '../subscriptions/subscription-quota.js';
import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { BusinessCodes } from '../../database/persistence/business-codes.js';
import { contractFor } from '../../database/persistence/collection-contracts.js';
import {
  newPhysicalDocument,
  physicalField as f,
  toLogicalDocument,
} from '../../database/persistence/document-mapper.js';

type Doc = Record<string, unknown>;
type ConsignmentFilters = {
  status: string;
  storeIds?: string[];
  productIds?: string[];
  search?: string;
  fromDate?: Date;
  toDate?: Date;
  page: number;
  limit: number;
};

@Injectable()
export class ConsignmentsRepository {
  private readonly logger = new Logger(ConsignmentsRepository.name);
  private readonly codes: BusinessCodes;
  private indexesCheckedAt = 0;
  constructor(@InjectConnection() private readonly connection: Connection) {
    this.codes = new BusinessCodes(connection);
  }

  collection(
    entity:
      | 'workspaces'
      | 'stores'
      | 'storePrices'
      | 'products'
      | 'consignments'
      | 'consignmentItems'
      | 'inspectionItems'
      | 'stockMovements',
  ) {
    return this.connection.collection(contractFor(entity).collection);
  }

  async assertOperationalIndexes(): Promise<void> {
    if (Date.now() - this.indexesCheckedAt < 30000) return;
    const required = [
      {
        entity: 'stores',
        name: 'store_code_unique',
        keys: { [f('stores', '_id')]: 1 },
        unique: true,
      },
      {
        entity: 'storePrices',
        name: 'store_price_effective_lookup',
        keys: {
          [f('storePrices', 'workspaceId')]: 1,
          [f('storePrices', 'storeId')]: 1,
          [f('storePrices', 'productId')]: 1,
          [f('storePrices', 'effectiveFrom')]: -1,
        },
      },
      {
        entity: 'consignments',
        name: 'consignment_code_unique',
        keys: { [f('consignments', '_id')]: 1 },
        unique: true,
      },
      {
        entity: 'consignments',
        name: 'consignment_creation_key_unique',
        keys: {
          [f('consignments', 'workspaceId')]: 1,
          [f('consignments', 'creationKey')]: 1,
        },
        unique: true,
        partial: {
          [f('consignments', 'creationKey')]: { $type: 'string' },
        },
      },
      {
        entity: 'consignments',
        name: 'consignment_operation_key_unique',
        keys: {
          [f('consignments', 'workspaceId')]: 1,
          [f('consignments', 'operationKey')]: 1,
        },
        unique: true,
        partial: {
          [f('consignments', 'operationKey')]: { $type: 'string' },
        },
      },
      {
        entity: 'consignments',
        name: 'consignment_status_period',
        keys: {
          [f('consignments', 'workspaceId')]: 1,
          [f('consignments', 'status')]: 1,
          [f('consignments', 'consignmentDate')]: -1,
        },
      },
      {
        entity: 'consignmentItems',
        name: 'consignment_item_code_unique',
        keys: { [f('consignmentItems', '_id')]: 1 },
        unique: true,
      },
      {
        entity: 'consignmentItems',
        name: 'consignment_item_header',
        keys: {
          [f('consignmentItems', 'workspaceId')]: 1,
          [f('consignmentItems', 'consignmentId')]: 1,
        },
      },
      {
        entity: 'stockMovements',
        name: 'stock_operation_entry_unique',
        keys: {
          [f('stockMovements', 'workspaceId')]: 1,
          [f('stockMovements', 'operationKey')]: 1,
          [f('stockMovements', 'entryKey')]: 1,
        },
        unique: true,
      },
    ] as const;
    let checking = '';
    try {
      for (const spec of required) {
        checking = spec.name;
        const indexes = await this.collection(spec.entity)
          .listIndexes({ maxTimeMS: 5000 })
          .toArray();
        const actual = indexes.find((index) => index.name === spec.name);
        if (
          !actual ||
          JSON.stringify(actual.key) !== JSON.stringify(spec.keys) ||
          (actual.unique === true) !==
            ('unique' in spec && spec.unique === true) ||
          JSON.stringify(actual.partialFilterExpression ?? null) !==
            JSON.stringify('partial' in spec ? spec.partial : null)
        )
          throw new Error('CONSIGNMENT_INDEXES_REQUIRED');
      }
      this.indexesCheckedAt = Date.now();
    } catch (error) {
      const missing =
        error instanceof Error &&
        error.message === 'CONSIGNMENT_INDEXES_REQUIRED';
      this.logger.warn({
        event: 'consignment.index_check_failed',
        index: checking,
        reason: missing ? 'missing_or_mismatched' : 'database_check_failed',
      });
      throw new Error(
        missing
          ? 'CONSIGNMENT_INDEXES_REQUIRED'
          : 'CONSIGNMENT_INDEX_CHECK_FAILED',
      );
    }
  }

  async workspaceForOwner(userId: string): Promise<{
    _id: string;
    businessName: string;
    logoImage?: string | null;
    receiptProfile?: Record<string, string>;
  } | null> {
    const row = await this.collection('workspaces').findOne({
      [f('workspaces', 'ownerUserId')]: userId,
    });
    if (!row) return null;
    return {
      _id: String(
        row[f('workspaces', '_id')] ??
          row[f('consignments', 'workspaceId')] ??
          '',
      ),
      businessName: String(row[f('workspaces', 'businessName')] ?? ''),
      logoImage: row[f('workspaces', 'logoImage')] ?? null,
      receiptProfile: row[f('workspaces', 'receiptProfile')]
        ? (toLogicalDocument('workspaces', {
            [f('workspaces', 'receiptProfile')]:
              row[f('workspaces', 'receiptProfile')],
          }).receiptProfile as Record<string, string>)
        : undefined,
    };
  }

  async list(workspaceId: string, filters: ConsignmentFilters) {
    const summaryFilter: Doc = {
      [f('consignments', 'workspaceId')]: workspaceId,
      [f('consignments', 'status')]: 'confirmed',
    };
    if (filters.storeIds?.length)
      summaryFilter[f('consignments', 'storeId')] =
        filters.storeIds.length === 1
          ? filters.storeIds[0]
          : { $in: filters.storeIds };
    if (filters.fromDate || filters.toDate) {
      summaryFilter[f('consignments', 'consignmentDate')] = {
        ...(filters.fromDate ? { $gte: filters.fromDate } : {}),
        ...(filters.toDate ? { $lt: filters.toDate } : {}),
      };
    }
    if (filters.search) {
      const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      summaryFilter.$or = [
        {
          [f('consignments', 'documentNo')]: { $regex: escaped, $options: 'i' },
        },
        {
          [f('consignments', 'storeNameSnapshot')]: {
            $regex: escaped,
            $options: 'i',
          },
        },
      ];
    }
    if (filters.productIds?.length) {
      const matchingHeaders = await this.collection('consignmentItems')
        .aggregate<{ _id: string }>([
          {
            $match: {
              [f('consignmentItems', 'workspaceId')]: workspaceId,
              [f('consignmentItems', 'productId')]:
                filters.productIds.length === 1
                  ? filters.productIds[0]
                  : { $in: filters.productIds },
            },
          },
          { $group: { _id: `$${f('consignmentItems', 'consignmentId')}` } },
        ])
        .maxTimeMS(10000)
        .toArray();
      summaryFilter[f('consignments', '_id')] = {
        $in: matchingHeaders.map((item) => item._id),
      };
    }

    const filter: Doc = { ...summaryFilter };
    if (filters.status === 'all') delete filter[f('consignments', 'status')];
    else filter[f('consignments', 'status')] = filters.status;
    const collection = this.collection('consignments');
    const itemsCollection = this.collection('consignmentItems');
    const [rows, total, summaryCount, summaryRows] = await Promise.all([
      collection
        .find(filter)
        .sort({ [f('consignments', 'consignmentDate')]: -1 })
        .skip((filters.page - 1) * filters.limit)
        .limit(filters.limit)
        .maxTimeMS(10000)
        .toArray(),
      collection.countDocuments(filter, { maxTimeMS: 10000 }),
      collection.countDocuments(summaryFilter, { maxTimeMS: 10000 }),
      collection
        .aggregate<{
          totalQty: number;
          totalValue: number;
        }>([
          { $match: summaryFilter },
          {
            $lookup: {
              from: contractFor('consignmentItems').collection,
              localField: f('consignments', '_id'),
              foreignField: f('consignmentItems', 'consignmentId'),
              pipeline: [
                {
                  $match: {
                    [f('consignmentItems', 'workspaceId')]: workspaceId,
                  },
                },
                {
                  $project: {
                    [f('consignmentItems', 'qtyPlaced')]: 1,
                    [f('consignmentItems', 'unitPriceSnapshot')]: 1,
                  },
                },
              ],
              as: 'lineItems',
            },
          },
          { $unwind: { path: '$lineItems', preserveNullAndEmptyArrays: true } },
          {
            $group: {
              _id: null,
              totalQty: {
                $sum: {
                  $ifNull: [
                    `$lineItems.${f('consignmentItems', 'qtyPlaced')}`,
                    0,
                  ],
                },
              },
              totalValue: {
                $sum: {
                  $multiply: [
                    {
                      $ifNull: [
                        `$lineItems.${f('consignmentItems', 'qtyPlaced')}`,
                        0,
                      ],
                    },
                    {
                      $ifNull: [
                        `$lineItems.${f('consignmentItems', 'unitPriceSnapshot')}`,
                        0,
                      ],
                    },
                  ],
                },
              },
            },
          },
        ])
        .maxTimeMS(10000)
        .toArray(),
    ]);

    const items = rows.length
      ? await itemsCollection
          .find({
            [f('consignmentItems', 'workspaceId')]: workspaceId,
            [f('consignmentItems', 'consignmentId')]: {
              $in: rows.map((row) => row[f('consignments', '_id')]),
            },
          })
          .toArray()
      : [];

    const itemsByConsignment = new Map<string, Doc[]>();
    for (const item of items) {
      const consignmentId = String(
        item[f('consignmentItems', 'consignmentId')],
      );
      itemsByConsignment.set(consignmentId, [
        ...(itemsByConsignment.get(consignmentId) ?? []),
        item,
      ]);
    }

    const previewProductIds = [...itemsByConsignment.values()]
      .map(
        (consignmentItems) =>
          consignmentItems[0]?.[f('consignmentItems', 'productId')],
      )
      .filter(
        (productId): productId is string => typeof productId === 'string',
      );
    const photoProducts = previewProductIds.length
      ? await this.collection('products')
          .find({
            [f('products', 'workspaceId')]: workspaceId,
            [f('products', '_id')]: { $in: previewProductIds },
          })
          .project({
            [f('products', '_id')]: 1,
            [f('products', 'imageUrl')]: 1,
          })
          .maxTimeMS(10000)
          .toArray()
      : [];
    const productsWithPhoto = new Set(
      photoProducts
        .filter((product) => Boolean(product[f('products', 'imageUrl')]))
        .map((product) => String(product[f('products', '_id')])),
    );

    const result = rows.map((row) => {
      const consignment = toLogicalDocument('consignments', row) as Doc;
      const consignmentItems = (
        itemsByConsignment.get(String(row[f('consignments', '_id')])) ?? []
      ).map((item) => toLogicalDocument('consignmentItems', item));
      const logicalItems = consignmentItems as Doc[];
      const totalQty = logicalItems.reduce(
        (sum, item) => sum + Number(item.qtyPlaced ?? 0),
        0,
      );
      const totalValue = logicalItems.reduce(
        (sum, item) =>
          sum +
          Number(item.qtyPlaced ?? 0) * Number(item.unitPriceSnapshot ?? 0),
        0,
      );
      const expiryDates = logicalItems
        .map((item) => item.expiryDate)
        .filter((value): value is Date => value instanceof Date);
      return {
        ...consignment,
        itemCount: logicalItems.length,
        totalQty,
        totalValue,
        firstItem: logicalItems.length
          ? {
              productId: logicalItems[0]!.productId,
              productNameSnapshot: logicalItems[0]!.productNameSnapshot,
              unitSnapshot: logicalItems[0]!.unitSnapshot,
              qtyPlaced: logicalItems[0]!.qtyPlaced,
              unitPriceSnapshot: logicalItems[0]!.unitPriceSnapshot,
              hasPhoto: productsWithPhoto.has(
                String(logicalItems[0]!.productId),
              ),
            }
          : null,
        nearestExpiry: expiryDates.length
          ? new Date(
              Math.min(...expiryDates.map((date) => date.getTime())),
            ).toISOString()
          : null,
        items: logicalItems,
      };
    });

    return {
      workspaceReady: true,
      items: result,
      total,
      page: filters.page,
      limit: filters.limit,
      summary: {
        totalConsignments: summaryCount,
        totalQty: summaryRows[0]?.totalQty ?? 0,
        totalValue: summaryRows[0]?.totalValue ?? 0,
      },
    };
  }

  async options(workspaceId: string, storeId?: string, asOf = new Date()) {
    const [stores, products] = await Promise.all([
      this.collection('stores')
        .find({
          [f('stores', 'workspaceId')]: workspaceId,
          [f('stores', 'status')]: 'active',
        })
        .sort({ [f('stores', 'name')]: 1 })
        .toArray(),
      this.collection('products')
        .find({
          [f('products', 'workspaceId')]: workspaceId,
          [f('products', 'status')]: 'active',
        })
        .sort({ [f('products', 'name')]: 1 })
        .toArray(),
    ]);

    const prices = storeId
      ? await this.collection('storePrices')
          .find({
            [f('storePrices', 'workspaceId')]: workspaceId,
            [f('storePrices', 'storeId')]: storeId,
            [f('storePrices', 'status')]: 'active',
            [f('storePrices', 'effectiveFrom')]: { $lte: asOf },
            $or: [
              { [f('storePrices', 'effectiveTo')]: { $exists: false } },
              { [f('storePrices', 'effectiveTo')]: null },
              { [f('storePrices', 'effectiveTo')]: { $gte: asOf } },
            ],
          })
          .sort({
            [f('storePrices', 'productId')]: 1,
            [f('storePrices', 'effectiveFrom')]: -1,
          })
          .maxTimeMS(10000)
          .toArray()
      : [];
    const pricesByProduct = new Map<string, number>();
    for (const price of prices) {
      const productId = String(price[f('storePrices', 'productId')]);
      if (!pricesByProduct.has(productId))
        pricesByProduct.set(
          productId,
          Number(price[f('storePrices', 'consignmentPrice')]),
        );
    }

    return {
      stores: stores.map((row) => ({
        _id: row[f('stores', '_id')],
        name: row[f('stores', 'name')],
        addressText: row[f('stores', 'addressText')] ?? null,
      })),
      products: products.map((row) => ({
        _id: row[f('products', '_id')],
        name: row[f('products', 'name')],
        unit: row[f('products', 'unit')],
        ownerAvailableQty: row[f('products', 'ownerAvailableQty')],
        defaultShelfLifeDays: row[f('products', 'defaultShelfLifeDays')],
        productionDate: row[f('products', 'productionDate')] ?? null,
        expiryDate: row[f('products', 'expiryDate')] ?? null,
        baseReferencePrice: row[f('products', 'baseReferencePrice')] ?? null,
        hasPhoto: Boolean(row[f('products', 'imageUrl')]),
        storePrice:
          pricesByProduct.get(String(row[f('products', '_id')])) ?? null,
      })),
    };
  }

  async effectivePrice(
    workspaceId: string,
    storeId: string,
    productId: string,
    asOf: Date,
  ): Promise<number | undefined> {
    const record = await this.collection('storePrices').findOne(
      {
        [f('storePrices', 'workspaceId')]: workspaceId,
        [f('storePrices', 'storeId')]: storeId,
        [f('storePrices', 'productId')]: productId,
        [f('storePrices', 'status')]: 'active',
        [f('storePrices', 'effectiveFrom')]: { $lte: asOf },
        $or: [
          { [f('storePrices', 'effectiveTo')]: { $exists: false } },
          { [f('storePrices', 'effectiveTo')]: null },
          { [f('storePrices', 'effectiveTo')]: { $gte: asOf } },
        ],
      },
      { sort: { [f('storePrices', 'effectiveFrom')]: -1 } },
    );
    if (!record) return undefined;
    return Number(record[f('storePrices', 'consignmentPrice')]);
  }

  async findDraft(workspaceId: string, consignmentId: string) {
    const row = await this.collection('consignments').findOne({
      [f('consignments', 'workspaceId')]: workspaceId,
      [f('consignments', '_id')]: consignmentId,
      [f('consignments', 'status')]: 'draft',
    });
    return row;
  }

  async create(
    workspaceId: string,
    userId: string,
    input: {
      creationKey: string;
      creationRequestHash: string;
      storeId: string;
      consignmentDate: Date;
      notes?: string;
      items: Array<{
        productId: string;
        qty: number;
        unitPrice: number;
        batchCode?: string;
        productionDate?: Date;
        shelfLifeDays?: number;
        expiryDate: Date;
        productName: string;
        unit: string;
      }>;
    },
  ) {
    const existing = await this.findByCreationKey(
      workspaceId,
      input.creationKey,
    );
    if (existing) {
      if (existing.creationRequestHash !== input.creationRequestHash)
        throw new Error('IDEMPOTENCY_CONFLICT');
      return this.get(workspaceId, String(existing._id));
    }
    const store = await this.collection('stores').findOne({
      [f('stores', 'workspaceId')]: workspaceId,
      [f('stores', '_id')]: input.storeId,
      [f('stores', 'status')]: 'active',
    });
    if (!store) throw new Error('STORE_NOT_FOUND');

    const consignmentId = await this.codes.next('consignments', workspaceId);
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const header = newPhysicalDocument('consignments', {
          _id: consignmentId,
          workspaceId,
          documentNo: consignmentId,
          storeId: input.storeId,
          storeNameSnapshot: store[f('stores', 'name')],
          consignmentDate: input.consignmentDate,
          status: 'draft',
          notes: input.notes,
          createdByUserId: userId,
          creationKey: input.creationKey,
          creationRequestHash: input.creationRequestHash,
          version: 1,
        });
        await assertSubscriptionQuota(
          this.connection,
          workspaceId,
          'consignments',
          session,
        );
        await this.collection('consignments').insertOne(header, { session });

        for (const item of input.items) {
          const itemId = await this.codes.next('consignmentItems', workspaceId);
          await this.collection('consignmentItems').insertOne(
            newPhysicalDocument('consignmentItems', {
              _id: itemId,
              workspaceId,
              consignmentId,
              storeId: input.storeId,
              productId: item.productId,
              productNameSnapshot: item.productName,
              unitSnapshot: item.unit,
              qtyPlaced: item.qty,
              // Drafts have no effect on store inventory until confirm.
              qtyRemainingAtStore: 0,
              unitPriceSnapshot: item.unitPrice,
              batchCode: item.batchCode,
              productionDate: item.productionDate,
              shelfLifeDaysSnapshot: item.shelfLifeDays,
              expiryDate: item.expiryDate,
              status: 'active',
              version: 1,
            }),
            { session },
          );
        }
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      ) {
        const raced = await this.findByCreationKey(
          workspaceId,
          input.creationKey,
        );
        if (raced) {
          if (raced.creationRequestHash !== input.creationRequestHash)
            throw new Error('IDEMPOTENCY_CONFLICT');
          return this.get(workspaceId, String(raced._id));
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
    return this.get(workspaceId, consignmentId);
  }

  async findByCreationKey(workspaceId: string, creationKey: string) {
    const row = await this.collection('consignments').findOne({
      [f('consignments', 'workspaceId')]: workspaceId,
      [f('consignments', 'creationKey')]: creationKey,
    });
    return row ? (toLogicalDocument('consignments', row) as Doc) : null;
  }

  async updateDraft(
    workspaceId: string,
    consignmentId: string,
    input: {
      storeId: string;
      consignmentDate: Date;
      notes?: string;
      items: Array<{
        productId: string;
        qty: number;
        unitPrice: number;
        batchCode?: string;
        productionDate?: Date;
        shelfLifeDays?: number;
        expiryDate: Date;
        productName: string;
        unit: string;
      }>;
      expectedVersion: number;
    },
  ) {
    const store = await this.collection('stores').findOne({
      [f('stores', 'workspaceId')]: workspaceId,
      [f('stores', '_id')]: input.storeId,
      [f('stores', 'status')]: 'active',
    });
    if (!store) throw new Error('STORE_NOT_FOUND');
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const updated = await this.collection('consignments').updateOne(
          {
            [f('consignments', 'workspaceId')]: workspaceId,
            [f('consignments', '_id')]: consignmentId,
            [f('consignments', 'status')]: 'draft',
            [f('consignments', 'version')]: input.expectedVersion,
          },
          {
            $set: {
              [f('consignments', 'storeId')]: input.storeId,
              [f('consignments', 'storeNameSnapshot')]:
                store[f('stores', 'name')],
              [f('consignments', 'consignmentDate')]: input.consignmentDate,
              [f('consignments', 'notes')]: input.notes,
              [f('consignments', 'updatedAt')]: new Date(),
            },
            $inc: { [f('consignments', 'version')]: 1 },
          },
          { session },
        );
        if (updated.matchedCount !== 1)
          throw new Error('DRAFT_CONCURRENT_CHANGE');
        await this.collection('consignmentItems').deleteMany(
          {
            [f('consignmentItems', 'workspaceId')]: workspaceId,
            [f('consignmentItems', 'consignmentId')]: consignmentId,
            [f('consignmentItems', 'qtyRemainingAtStore')]: 0,
          },
          { session },
        );
        for (const item of input.items) {
          const itemId = await this.codes.next('consignmentItems', workspaceId);
          await this.collection('consignmentItems').insertOne(
            newPhysicalDocument('consignmentItems', {
              _id: itemId,
              workspaceId,
              consignmentId,
              storeId: input.storeId,
              productId: item.productId,
              productNameSnapshot: item.productName,
              unitSnapshot: item.unit,
              qtyPlaced: item.qty,
              qtyRemainingAtStore: 0,
              unitPriceSnapshot: item.unitPrice,
              batchCode: item.batchCode,
              productionDate: item.productionDate,
              shelfLifeDaysSnapshot: item.shelfLifeDays,
              expiryDate: item.expiryDate,
              status: 'active',
              version: 1,
            }),
            { session },
          );
        }
      });
    } finally {
      await session.endSession();
    }
    return this.get(workspaceId, consignmentId);
  }

  async get(workspaceId: string, consignmentId: string): Promise<Doc | null> {
    const row = await this.collection('consignments').findOne({
      [f('consignments', 'workspaceId')]: workspaceId,
      [f('consignments', '_id')]: consignmentId,
    });
    if (!row) return null;
    const items = await this.collection('consignmentItems')
      .find({
        [f('consignmentItems', 'workspaceId')]: workspaceId,
        [f('consignmentItems', 'consignmentId')]: consignmentId,
      })
      .toArray();
    const logicalItems = items.map((item) =>
      toLogicalDocument('consignmentItems', item),
    );
    const store = await this.collection('stores').findOne({
      [f('stores', 'workspaceId')]: workspaceId,
      [f('stores', '_id')]: row[f('consignments', 'storeId')],
    });
    // Pembatalan hanya tersedia untuk draft dan penitipan confirmed yang
    // seluruh batch-nya masih utuh dan belum dirujuk pengecekan mana pun.
    const status = String(row[f('consignments', 'status')]);
    let voidable = status === 'draft';
    if (status === 'confirmed') {
      const untouched = logicalItems.every(
        (item) =>
          String(item['status'] ?? '') === 'active' &&
          Number(item['qtyRemainingAtStore']) === Number(item['qtyPlaced']),
      );
      if (untouched) {
        const referenced = await this.collection('inspectionItems').findOne({
          [f('inspectionItems', 'workspaceId')]: workspaceId,
          [f('inspectionItems', 'consignmentItemId')]: {
            $in: logicalItems.map((item) => String(item['_id'])),
          },
        });
        voidable = referenced === null;
      }
    }
    return {
      ...toLogicalDocument('consignments', row),
      storeMapsUrl: store ? store[f('stores', 'mapsUrl')] || null : null,
      storeHasPhoto: store ? Boolean(store[f('stores', 'imageUrl')]) : false,
      voidable,
      items: logicalItems,
    };
  }

  async voidConsignment(
    workspaceId: string,
    userId: string,
    consignmentId: string,
    reason: string,
    notes?: string,
  ) {
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const header = await this.collection('consignments').findOne(
          {
            [f('consignments', 'workspaceId')]: workspaceId,
            [f('consignments', '_id')]: consignmentId,
          },
          { session },
        );
        if (!header) throw new Error('CONSIGNMENT_NOT_FOUND');
        const status = String(header[f('consignments', 'status')]);
        if (status === 'voided') return;
        if (status !== 'draft' && status !== 'confirmed')
          throw new Error('CONSIGNMENT_INVALID_STATUS');
        const items = await this.collection('consignmentItems')
          .find(
            {
              [f('consignmentItems', 'workspaceId')]: workspaceId,
              [f('consignmentItems', 'consignmentId')]: consignmentId,
            },
            { session },
          )
          .toArray();
        if (status === 'confirmed') {
          for (const item of items) {
            const itemId = String(item[f('consignmentItems', '_id')]);
            if (
              item[f('consignmentItems', 'status')] !== 'active' ||
              Number(item[f('consignmentItems', 'qtyRemainingAtStore')]) !==
                Number(item[f('consignmentItems', 'qtyPlaced')])
            )
              throw new Error('CONSIGNMENT_ALREADY_USED');
            const inspected = await this.collection('inspectionItems').findOne(
              {
                [f('inspectionItems', 'workspaceId')]: workspaceId,
                [f('inspectionItems', 'consignmentItemId')]: itemId,
              },
              { session },
            );
            if (inspected) throw new Error('CONSIGNMENT_ALREADY_USED');
          }
        }
        const now = new Date();
        const updated = await this.collection('consignments').updateOne(
          {
            [f('consignments', 'workspaceId')]: workspaceId,
            [f('consignments', '_id')]: consignmentId,
            [f('consignments', 'status')]: status,
            [f('consignments', 'version')]:
              header[f('consignments', 'version')],
          },
          {
            $set: {
              [f('consignments', 'status')]: 'voided',
              [f('consignments', 'voidReason')]: reason,
              [f('consignments', 'voidNotes')]: notes ?? null,
              [f('consignments', 'voidedAt')]: now,
              [f('consignments', 'voidedByUserId')]: userId,
              [f('consignments', 'updatedAt')]: now,
            },
            $inc: { [f('consignments', 'version')]: 1 },
          },
          { session },
        );
        if (updated.matchedCount !== 1)
          throw new Error('CONSIGNMENT_CONCURRENT_CHANGE');
        for (const item of items) {
          const itemId = String(item[f('consignmentItems', '_id')]);
          const productId = String(item[f('consignmentItems', 'productId')]);
          const qty = Number(item[f('consignmentItems', 'qtyPlaced')]);
          if (status === 'confirmed') {
            const productUpdated = await this.collection('products').updateOne(
              {
                [f('products', 'workspaceId')]: workspaceId,
                [f('products', '_id')]: productId,
              },
              {
                $inc: {
                  [f('products', 'ownerAvailableQty')]: qty,
                  [f('products', 'version')]: 1,
                },
              },
              { session },
            );
            if (productUpdated.matchedCount !== 1)
              throw new Error('PRODUCT_NOT_FOUND');
            for (const [locationType, qtyIn, qtyOut] of [
              ['owner', qty, 0],
              ['store', 0, qty],
            ] as const) {
              const original = await this.collection('stockMovements').findOne(
                {
                  [f('stockMovements', 'workspaceId')]: workspaceId,
                  [f('stockMovements', 'referenceId')]: consignmentId,
                  [f('stockMovements', 'movementType')]: 'consignment',
                  [f('stockMovements', 'entryKey')]:
                    `${locationType}:${itemId}`,
                },
                { session },
              );
              if (!original) throw new Error('CONSIGNMENT_LEDGER_MISSING');
              await this.collection('stockMovements').insertOne(
                newPhysicalDocument('stockMovements', {
                  workspaceId,
                  productId,
                  storeId: String(header[f('consignments', 'storeId')]),
                  locationType,
                  movementType: 'reversal',
                  qtyIn,
                  qtyOut,
                  referenceType: 'consignment',
                  referenceId: consignmentId,
                  occurredAt: now,
                  actorUserId: userId,
                  reversalOfMovementId: original._id,
                  notes: reason,
                  operationKey: `consignment.void:${consignmentId}`,
                  entryKey: `${locationType}:${itemId}`,
                }),
                { session },
              );
            }
          }
          const itemUpdated = await this.collection(
            'consignmentItems',
          ).updateOne(
            {
              [f('consignmentItems', 'workspaceId')]: workspaceId,
              [f('consignmentItems', '_id')]: itemId,
              [f('consignmentItems', 'status')]: 'active',
            },
            {
              $set: {
                [f('consignmentItems', 'status')]: 'voided',
                [f('consignmentItems', 'qtyRemainingAtStore')]: 0,
                [f('consignmentItems', 'updatedAt')]: now,
              },
              $inc: { [f('consignmentItems', 'version')]: 1 },
            },
            { session },
          );
          if (itemUpdated.matchedCount !== 1)
            throw new Error('CONSIGNMENT_CONCURRENT_CHANGE');
        }
      });
    } finally {
      await session.endSession();
    }
    return this.get(workspaceId, consignmentId);
  }

  async confirm(
    workspaceId: string,
    userId: string,
    consignmentId: string,
    operationKey: string,
  ) {
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const header = await this.collection('consignments').findOne(
          {
            [f('consignments', 'workspaceId')]: workspaceId,
            [f('consignments', '_id')]: consignmentId,
          },
          { session },
        );
        if (!header) throw new Error('CONSIGNMENT_NOT_FOUND');
        if (header[f('consignments', 'status')] === 'confirmed') {
          return;
        }
        if (header[f('consignments', 'status')] !== 'draft')
          throw new Error('CONSIGNMENT_INVALID_STATUS');

        const items = await this.collection('consignmentItems')
          .find(
            {
              [f('consignmentItems', 'workspaceId')]: workspaceId,
              [f('consignmentItems', 'consignmentId')]: consignmentId,
            },
            { session },
          )
          .toArray();

        const store = await this.collection('stores').findOne(
          {
            [f('stores', 'workspaceId')]: workspaceId,
            [f('stores', '_id')]: header[f('consignments', 'storeId')],
            [f('stores', 'status')]: 'active',
          },
          { session },
        );
        if (!store) throw new Error('STORE_NOT_FOUND');

        const workspaceRow = await this.collection('workspaces').findOne(
          { [f('workspaces', '_id')]: workspaceId },
          { session },
        );
        if (!workspaceRow) throw new Error('WORKSPACE_NOT_FOUND');
        const receiptProfile = workspaceRow[f('workspaces', 'receiptProfile')]
          ? (toLogicalDocument('workspaces', {
              [f('workspaces', 'receiptProfile')]:
                workspaceRow[f('workspaces', 'receiptProfile')],
            }).receiptProfile as Record<string, string>)
          : undefined;

        for (const item of items) {
          const productId = String(item[f('consignmentItems', 'productId')]);
          const qty = Number(item[f('consignmentItems', 'qtyPlaced')]);
          const product = await this.collection('products').findOne(
            {
              [f('products', 'workspaceId')]: workspaceId,
              [f('products', '_id')]: productId,
              [f('products', 'status')]: 'active',
            },
            { session },
          );
          if (!product) throw new Error('PRODUCT_NOT_FOUND');
          const available = Number(
            product[f('products', 'ownerAvailableQty')] ?? 0,
          );
          if (available < qty) throw new Error('INSUFFICIENT_OWNER_STOCK');
          const updated = await this.collection('products').updateOne(
            {
              [f('products', 'workspaceId')]: workspaceId,
              [f('products', '_id')]: productId,
              [f('products', 'ownerAvailableQty')]: { $gte: qty },
              [f('products', 'version')]: product[f('products', 'version')],
            },
            {
              $inc: {
                [f('products', 'ownerAvailableQty')]: -qty,
                [f('products', 'version')]: 1,
              },
            },
            { session },
          );
          if (updated.matchedCount !== 1)
            throw new Error('PRODUCT_CONCURRENT_CHANGE');

          await this.collection('stockMovements').insertOne(
            newPhysicalDocument('stockMovements', {
              workspaceId,
              productId,
              storeId: String(header[f('consignments', 'storeId')]),
              locationType: 'owner',
              movementType: 'consignment',
              qtyIn: 0,
              qtyOut: qty,
              referenceType: 'consignment',
              referenceId: consignmentId,
              occurredAt: new Date(),
              actorUserId: userId,
              operationKey,
              entryKey: `owner:${item[f('consignmentItems', '_id')]}`,
            }),
            { session },
          );
          await this.collection('stockMovements').insertOne(
            newPhysicalDocument('stockMovements', {
              workspaceId,
              productId,
              storeId: String(header[f('consignments', 'storeId')]),
              locationType: 'store',
              movementType: 'consignment',
              qtyIn: qty,
              qtyOut: 0,
              referenceType: 'consignment',
              referenceId: consignmentId,
              occurredAt: new Date(),
              actorUserId: userId,
              operationKey,
              entryKey: `store:${item[f('consignmentItems', '_id')]}`,
            }),
            { session },
          );
        }

        const now = new Date();
        await this.collection('consignments').updateOne(
          {
            [f('consignments', 'workspaceId')]: workspaceId,
            [f('consignments', '_id')]: consignmentId,
            [f('consignments', 'status')]: 'draft',
          },
          {
            $set: {
              [f('consignments', 'status')]: 'confirmed',
              [f('consignments', 'confirmedAt')]: now,
              [f('consignments', 'operationKey')]: operationKey,
              [f('consignments', 'receiptNameSnapshot')]:
                receiptProfile?.displayName ||
                workspaceRow[f('workspaces', 'businessName')],
              [f('consignments', 'receiptPhoneSnapshot')]:
                receiptProfile?.phone || null,
              [f('consignments', 'receiptAddressSnapshot')]:
                receiptProfile?.address || null,
              [f('consignments', 'receiptFooterSnapshot')]:
                receiptProfile?.footerText || null,
              [f('consignments', 'updatedAt')]: now,
            },
            $inc: { [f('consignments', 'version')]: 1 },
          },
          { session },
        );
        await this.collection('consignmentItems').updateMany(
          {
            [f('consignmentItems', 'workspaceId')]: workspaceId,
            [f('consignmentItems', 'consignmentId')]: consignmentId,
            [f('consignmentItems', 'status')]: 'active',
          },
          [
            {
              $set: {
                [f('consignmentItems', 'status')]: 'active',
                [f('consignmentItems', 'qtyRemainingAtStore')]:
                  `$${f('consignmentItems', 'qtyPlaced')}`,
              },
            },
          ],
          { session },
        );
      });
    } finally {
      await session.endSession();
    }
    return this.get(workspaceId, consignmentId);
  }
}
