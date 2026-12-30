import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { contractFor } from '../../database/persistence/collection-contracts.js';
import { physicalField as f } from '../../database/persistence/document-mapper.js';

@Injectable()
export class RemindersRepository {
  constructor(@InjectConnection() private readonly connection: Connection) {}
  private collection(
    entity: 'workspaces' | 'stores' | 'reminders' | 'consignmentItems',
  ) {
    return this.connection.collection(contractFor(entity).collection);
  }
  async workspace(userId: string): Promise<string | null> {
    const row = await this.collection('workspaces').findOne(
      { [f('workspaces', 'ownerUserId')]: userId },
      { projection: { [f('workspaces', '_id')]: 1, _id: 0 } },
    );
    return row ? String(row[f('workspaces', '_id')]) : null;
  }
  async list(workspaceId: string) {
    const [visits, batches, stores] = await Promise.all([
      this.collection('reminders')
        .find({
          [f('reminders', 'workspaceId')]: workspaceId,
          [f('reminders', 'type')]: { $in: ['visit', 'visit_interval'] },
          [f('reminders', 'status')]: {
            $in: ['pending', 'scheduled', 'due', 'snoozed'],
          },
        })
        .sort({ [f('reminders', 'scheduledAt')]: 1 })
        .limit(100)
        .maxTimeMS(10000)
        .toArray(),
      this.collection('consignmentItems')
        .find({
          [f('consignmentItems', 'workspaceId')]: workspaceId,
          [f('consignmentItems', 'status')]: 'active',
          [f('consignmentItems', 'qtyRemainingAtStore')]: { $gt: 0 },
          [f('consignmentItems', 'expiryDate')]: { $type: 'date' },
        })
        .sort({ [f('consignmentItems', 'expiryDate')]: 1 })
        .limit(100)
        .maxTimeMS(10000)
        .toArray(),
      this.collection('stores')
        .find({ [f('stores', 'workspaceId')]: workspaceId })
        .project({ [f('stores', '_id')]: 1, [f('stores', 'name')]: 1, _id: 0 })
        .maxTimeMS(10000)
        .toArray(),
    ]);
    const names = new Map(
      stores.map((row) => [
        String(row[f('stores', '_id')]),
        String(row[f('stores', 'name')]),
      ]),
    );
    return [
      ...visits.map((row) => ({
        id: String(row[f('reminders', '_id')]),
        type: 'visit',
        storeId: String(row[f('reminders', 'storeId')]),
        storeName:
          names.get(String(row[f('reminders', 'storeId')])) ?? 'Mitra Toko',
        scheduledAt: row[f('reminders', 'scheduledAt')],
      })),
      ...batches.map((row) => ({
        id: String(row[f('consignmentItems', '_id')]),
        type: 'expiry',
        storeId: String(row[f('consignmentItems', 'storeId')]),
        storeName:
          names.get(String(row[f('consignmentItems', 'storeId')])) ??
          'Mitra Toko',
        productName: String(row[f('consignmentItems', 'productNameSnapshot')]),
        quantity: Number(row[f('consignmentItems', 'qtyRemainingAtStore')]),
        scheduledAt: row[f('consignmentItems', 'expiryDate')],
      })),
    ].sort(
      (a, b) =>
        new Date(a.scheduledAt as string).getTime() -
        new Date(b.scheduledAt as string).getTime(),
    );
  }
}
