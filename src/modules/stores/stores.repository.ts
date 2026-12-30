import { assertSubscriptionQuota } from '../subscriptions/subscription-quota.js';
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { BusinessCodes } from '../../database/persistence/business-codes.js';
import { contractFor } from '../../database/persistence/collection-contracts.js';
import {
  newPhysicalDocument,
  physicalField as f,
  toLogicalDocument,
  toPhysicalDocument,
} from '../../database/persistence/document-mapper.js';

type Doc = Record<string, unknown>;
@Injectable()
export class StoresRepository {
  private readonly codes: BusinessCodes;
  constructor(@InjectConnection() private readonly connection: Connection) {
    this.codes = new BusinessCodes(connection);
  }
  private get stores() {
    return this.connection.collection(contractFor('stores').collection);
  }
  async workspace(userId: string): Promise<string | null> {
    const row = await this.connection
      .collection(contractFor('workspaces').collection)
      .findOne(
        { [f('workspaces', 'ownerUserId')]: userId },
        { projection: { [f('workspaces', '_id')]: 1, _id: 0 } },
      );
    return row ? String(row[f('workspaces', '_id')]) : null;
  }
  async list(workspaceId: string, status: string, search: string) {
    const filter: Doc = {
      [f('stores', 'workspaceId')]: workspaceId,
      [f('stores', 'status')]: status,
    };
    if (search)
      filter[f('stores', 'name')] = {
        $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        $options: 'i',
      };
    const rows = await this.stores
      .find(filter, { projection: { _id: 0 } })
      .sort({ [f('stores', 'name')]: 1 })
      .limit(100)
      .toArray();
    return rows.map((row) => toLogicalDocument('stores', row));
  }
  async find(workspaceId: string, storeId: string) {
    const row = await this.stores.findOne(
      {
        [f('stores', '_id')]: storeId,
        [f('stores', 'workspaceId')]: workspaceId,
      },
      { projection: { _id: 0 } },
    );
    return row ? toLogicalDocument('stores', row) : null;
  }
  async create(workspaceId: string, input: Doc) {
    const _id = await this.codes.next('stores', workspaceId);
    const row = newPhysicalDocument('stores', {
      _id,
      workspaceId,
      ...input,
      status: 'active',
      version: 1,
    });
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        await assertSubscriptionQuota(
          this.connection,
          workspaceId,
          'stores',
          session,
        );
        await this.stores.insertOne(row, { session });
      });
    } finally {
      await session.endSession();
    }
    return this.find(workspaceId, _id);
  }
  async replacePhoto(
    workspaceId: string,
    storeId: string,
    previous: unknown,
    filename: string | null,
  ) {
    const row = await this.stores.findOneAndUpdate(
      {
        [f('stores', '_id')]: storeId,
        [f('stores', 'workspaceId')]: workspaceId,
        [f('stores', 'status')]: 'active',
        [f('stores', 'imageUrl')]: previous ?? null,
      },
      {
        $set: toPhysicalDocument('stores', {
          imageUrl: filename,
          updatedAt: new Date(),
        }),
        $inc: { [f('stores', 'version')]: 1 },
      },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    return row ? toLogicalDocument('stores', row) : null;
  }
  async update(workspaceId: string, storeId: string, input: Doc) {
    const row = await this.stores.findOneAndUpdate(
      {
        [f('stores', '_id')]: storeId,
        [f('stores', 'workspaceId')]: workspaceId,
        [f('stores', 'status')]: 'active',
      },
      {
        $set: toPhysicalDocument('stores', input),
        $inc: { [f('stores', 'version')]: 1 },
      },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    return row ? toLogicalDocument('stores', row) : null;
  }
}
