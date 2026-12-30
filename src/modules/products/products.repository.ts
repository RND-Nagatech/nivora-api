import { assertSubscriptionQuota } from '../subscriptions/subscription-quota.js';
import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { BusinessCodes } from '../../database/persistence/business-codes.js';
import {
  newPhysicalDocument,
  physicalField as f,
  toLogicalDocument,
  toPhysicalDocument,
} from '../../database/persistence/document-mapper.js';
import {
  PRODUCT,
  STOCK_MOVEMENT,
  WORKSPACE,
  productSchema,
  stockMovementSchema,
  workspaceSchema,
} from './products.schemas.js';

type Doc = Record<string, unknown>;
export type ProductRecord = {
  _id: string;
  workspaceId: string;
  name: string;
  sku?: string;
  imageUrl?: string;
  unit: string;
  productionDate?: Date;
  expiryDate?: Date;
  defaultShelfLifeDays: number;
  baseReferencePrice?: number;
  ownerAvailableQty: number;
  status: string;
  version: number;
};
export type WorkspaceRecord = {
  _id: string;
  businessName: string;
  businessType?: string;
  address?: string;
  logoImage?: string | null;
  receiptProfile?: {
    displayName: string;
    phone: string;
    address: string;
    footerText: string;
  };
};

@Injectable()
export class ProductsRepository {
  private readonly codes: BusinessCodes;
  private checkedAt = 0;
  private readonly logger = new Logger(ProductsRepository.name);
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(WORKSPACE) private readonly workspaces: Model<Doc>,
    @InjectModel(PRODUCT) private readonly products: Model<Doc>,
    @InjectModel(STOCK_MOVEMENT) private readonly movements: Model<Doc>,
  ) {
    this.codes = new BusinessCodes(connection);
  }

  async assertIndexes(): Promise<void> {
    if (Date.now() - this.checkedAt < 30000) return;
    try {
      for (const [model, schema] of [
        [this.workspaces, workspaceSchema],
        [this.products, productSchema],
        [this.movements, stockMovementSchema],
      ] as const) {
        const actual = await model.collection
          .listIndexes({ maxTimeMS: 5000 })
          .toArray();
        for (const [keys, options] of schema.indexes()) {
          if (
            !actual.some(
              (index) =>
                JSON.stringify(index.key) === JSON.stringify(keys) &&
                (!options.unique || index.unique === true) &&
                JSON.stringify(index.partialFilterExpression) ===
                  JSON.stringify(options.partialFilterExpression),
            )
          )
            throw new Error('Missing catalog index');
        }
      }
      this.checkedAt = Date.now();
    } catch (_) {
      this.logger.warn(
        'Catalog indexes belum siap. Jalankan npm run db:catalog-indexes secara manual.',
      );
      throw new ServiceUnavailableException({
        code: 'CATALOG_INDEXES_REQUIRED',
        message: 'Katalog belum siap.',
      });
    }
  }

  async workspaceForOwner(userId: string): Promise<WorkspaceRecord | null> {
    const doc = await this.workspaces
      .findOne({ [f('workspaces', 'ownerUserId')]: userId })
      .select({
        _id: 0,
        [f('workspaces', '_id')]: 1,
        [f('workspaces', 'businessName')]: 1,
        [f('workspaces', 'businessType')]: 1,
        [f('workspaces', 'address')]: 1,
        [f('workspaces', 'receiptProfile')]: 1,
        [f('workspaces', 'logoImage')]: 1,
      })
      .lean()
      .exec();
    return doc
      ? (toLogicalDocument('workspaces', doc) as WorkspaceRecord)
      : null;
  }

  async updateLogo(
    userId: string,
    workspaceId: string,
    logoImage: string | null,
  ): Promise<WorkspaceRecord | null> {
    const updated = await this.workspaces
      .findOneAndUpdate(
        {
          [f('workspaces', '_id')]: workspaceId,
          [f('workspaces', 'ownerUserId')]: userId,
        },
        {
          $set: { [f('workspaces', 'logoImage')]: logoImage },
          $inc: { [f('workspaces', 'version')]: 1 },
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    return updated
      ? (toLogicalDocument('workspaces', updated) as WorkspaceRecord)
      : null;
  }

  async createWorkspace(
    userId: string,
    businessName: string,
  ): Promise<WorkspaceRecord> {
    const code = await this.codes.next('workspaces');
    const physical = newPhysicalDocument('workspaces', {
      _id: code,
      ownerUserId: userId,
      businessName,
      receiptProfile: {
        displayName: businessName,
        phone: '',
        address: '',
        footerText: '',
      },
      timezone: 'Asia/Jakarta',
      currency: 'IDR',
      version: 1,
    });
    await this.workspaces.create(physical);
    return { _id: code, businessName };
  }

  async updateWorkspace(
    userId: string,
    workspaceId: string,
    changes: { businessName: string; businessType: string; address: string },
  ): Promise<WorkspaceRecord | null> {
    const updated = await this.workspaces
      .findOneAndUpdate(
        {
          [f('workspaces', '_id')]: workspaceId,
          [f('workspaces', 'ownerUserId')]: userId,
        },
        {
          $set: toPhysicalDocument('workspaces', changes),
          $inc: { [f('workspaces', 'version')]: 1 },
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    return updated
      ? (toLogicalDocument('workspaces', updated) as WorkspaceRecord)
      : null;
  }

  async updateReceiptProfile(
    userId: string,
    workspaceId: string,
    receiptProfile: NonNullable<WorkspaceRecord['receiptProfile']>,
  ): Promise<WorkspaceRecord | null> {
    const updated = await this.workspaces
      .findOneAndUpdate(
        {
          [f('workspaces', '_id')]: workspaceId,
          [f('workspaces', 'ownerUserId')]: userId,
        },
        {
          $set: toPhysicalDocument('workspaces', { receiptProfile }),
          $inc: { [f('workspaces', 'version')]: 1 },
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    return updated
      ? (toLogicalDocument('workspaces', updated) as WorkspaceRecord)
      : null;
  }

  async list(
    workspaceId: string,
    search: string,
    status: string,
    page: number,
    limit: number,
  ) {
    const filter: Doc = {
      [f('products', 'workspaceId')]: workspaceId,
      [f('products', 'status')]: status,
    };
    if (search)
      filter[f('products', 'name')] = {
        $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        $options: 'i',
      };
    const [rows, total] = await Promise.all([
      this.products
        .find(filter)
        .select({
          _id: 0,
          [f('products', '_id')]: 1,
          [f('products', 'workspaceId')]: 1,
          [f('products', 'name')]: 1,
          [f('products', 'sku')]: 1,
          [f('products', 'imageUrl')]: 1,
          [f('products', 'unit')]: 1,
          [f('products', 'defaultShelfLifeDays')]: 1,
          [f('products', 'productionDate')]: 1,
          [f('products', 'expiryDate')]: 1,
          [f('products', 'baseReferencePrice')]: 1,
          [f('products', 'ownerAvailableQty')]: 1,
          [f('products', 'status')]: 1,
          [f('products', 'version')]: 1,
        })
        .sort({ [f('products', 'name')]: 1, [f('products', '_id')]: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.products.countDocuments(filter),
    ]);
    return {
      items: rows.map(
        (row) => toLogicalDocument('products', row) as ProductRecord,
      ),
      total,
      page,
      limit,
    };
  }

  async find(
    workspaceId: string,
    productId: string,
  ): Promise<ProductRecord | null> {
    const row = await this.products
      .findOne({
        [f('products', 'workspaceId')]: workspaceId,
        [f('products', '_id')]: productId,
      })
      .select({
        _id: 0,
        [f('products', '_id')]: 1,
        [f('products', 'workspaceId')]: 1,
        [f('products', 'name')]: 1,
        [f('products', 'sku')]: 1,
        [f('products', 'imageUrl')]: 1,
        [f('products', 'unit')]: 1,
        [f('products', 'defaultShelfLifeDays')]: 1,
        [f('products', 'productionDate')]: 1,
        [f('products', 'expiryDate')]: 1,
        [f('products', 'baseReferencePrice')]: 1,
        [f('products', 'ownerAvailableQty')]: 1,
        [f('products', 'status')]: 1,
        [f('products', 'version')]: 1,
      })
      .lean()
      .exec();
    return row ? (toLogicalDocument('products', row) as ProductRecord) : null;
  }

  async skuExists(
    workspaceId: string,
    sku: string,
    exceptId?: string,
  ): Promise<boolean> {
    const filter: Doc = {
      [f('products', 'workspaceId')]: workspaceId,
      [f('products', 'sku')]: sku,
    };
    if (exceptId) filter[f('products', '_id')] = { $ne: exceptId };
    return !!(await this.products.exists(filter));
  }

  async create(
    workspaceId: string,
    userId: string,
    input: {
      name: string;
      sku?: string;
      unit: string;
      productionDate: Date;
      expiryDate: Date;
      defaultShelfLifeDays: number;
      initialStock: number;
      baseReferencePrice?: number;
    },
  ): Promise<ProductRecord> {
    const productId = await this.codes.next('products', workspaceId);
    const now = new Date();
    const product = newPhysicalDocument('products', {
      _id: productId,
      workspaceId,
      name: input.name,
      ...(input.sku ? { sku: input.sku } : {}),
      unit: input.unit,
      productionDate: input.productionDate,
      expiryDate: input.expiryDate,
      defaultShelfLifeDays: input.defaultShelfLifeDays,
      ...(input.baseReferencePrice === undefined
        ? {}
        : { baseReferencePrice: input.baseReferencePrice }),
      ownerAvailableQty: input.initialStock,
      status: 'active',
      version: 1,
    });
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        await assertSubscriptionQuota(
          this.connection,
          workspaceId,
          'products',
          session,
        );
        await this.products.create([product], { session });
        if (input.initialStock > 0) {
          await this.movements.create(
            [
              newPhysicalDocument('stockMovements', {
                workspaceId,
                productId,
                locationType: 'owner',
                movementType: 'initial',
                qtyIn: input.initialStock,
                qtyOut: 0,
                referenceType: 'product',
                referenceId: productId,
                occurredAt: now,
                actorUserId: userId,
                operationKey: `product.create:${productId}`,
                entryKey: 'owner.initial',
              }),
            ],
            { session },
          );
        }
      });
    } finally {
      await session.endSession();
    }
    return {
      _id: productId,
      workspaceId,
      name: input.name,
      sku: input.sku,
      unit: input.unit,
      productionDate: input.productionDate,
      expiryDate: input.expiryDate,
      defaultShelfLifeDays: input.defaultShelfLifeDays,
      baseReferencePrice: input.baseReferencePrice,
      ownerAvailableQty: input.initialStock,
      status: 'active',
      version: 1,
    };
  }

  async update(
    workspaceId: string,
    productId: string,
    changes: Doc,
  ): Promise<ProductRecord | null> {
    const result = await this.products.updateOne(
      {
        [f('products', 'workspaceId')]: workspaceId,
        [f('products', '_id')]: productId,
        [f('products', 'status')]: 'active',
      },
      {
        $set: toPhysicalDocument('products', changes),
        $inc: { [f('products', 'version')]: 1 },
      },
    );
    return result.matchedCount ? this.find(workspaceId, productId) : null;
  }
}
