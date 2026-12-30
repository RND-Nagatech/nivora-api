import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  contractFor,
  type EntityName,
} from '../../database/persistence/collection-contracts.js';
import { physicalField as field } from '../../database/persistence/document-mapper.js';

type Workspace = { id: string; businessName: string; timezone: string };
type SaleDay = { day: string; amount: number; soldUnits: number };
type Activity = {
  type: 'sale' | 'consignment';
  title: string;
  occurredAt: Date;
  amount?: number;
};

@Injectable()
export class ReportsRepository {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private collection(entity: EntityName) {
    return this.connection.collection(contractFor(entity).collection);
  }

  async findOwnerWorkspace(userId: string): Promise<Workspace | null> {
    const record = await this.collection('workspaces').findOne(
      { [field('workspaces', 'ownerUserId')]: userId },
      {
        projection: {
          [field('workspaces', '_id')]: 1,
          [field('workspaces', 'businessName')]: 1,
          [field('workspaces', 'timezone')]: 1,
        },
        maxTimeMS: 10000,
      },
    );
    if (!record) return null;
    return {
      id: String(record[field('workspaces', '_id')]),
      businessName: String(record[field('workspaces', 'businessName')]),
      timezone: String(
        record[field('workspaces', 'timezone')] || 'Asia/Jakarta',
      ),
    };
  }

  async salesByDay(
    workspaceId: string,
    timezone: string,
    months: string[],
  ): Promise<SaleDay[]> {
    // Bound the scan in UTC, then classify each sale by the workspace's
    // calendar date. The one-day margin covers every valid IANA UTC offset.
    const sorted = [...months].sort();
    const firstMonth = sorted[0]!;
    const lastMonth = sorted[sorted.length - 1]!;
    const [lastYear, lastNumber] = lastMonth.split('-').map(Number);
    const from = new Date(firstMonth + '-01T00:00:00.000Z');
    from.setUTCDate(from.getUTCDate() - 1);
    const to = new Date(Date.UTC(lastYear!, lastNumber!, 2));
    const itemWorkspace = field('inspectionItems', 'workspaceId');
    const itemInspection = field('inspectionItems', 'inspectionId');
    const inspectionCode = field('inspections', '_id');
    const inspectionWorkspace = field('inspections', 'workspaceId');
    const inspectionDate = field('inspections', 'inspectionDate');
    const inspectionStatus = field('inspections', 'status');
    const qty = field('inspectionItems', 'qtySold');
    const price = field('inspectionItems', 'unitPriceSnapshot');
    const rows = await this.collection('inspections')
      .aggregate<SaleDay>([
        {
          $match: {
            [inspectionWorkspace]: workspaceId,
            [inspectionStatus]: 'confirmed',
            [inspectionDate]: { $gte: from, $lt: to },
          },
        },
        {
          $lookup: {
            from: contractFor('inspectionItems').collection,
            let: { code: `$${inspectionCode}` },
            pipeline: [
              {
                $match: {
                  [itemWorkspace]: workspaceId,
                  [qty]: { $gt: 0 },
                  $expr: { $eq: [`$${itemInspection}`, '$$code'] },
                },
              },
              { $project: { _id: 0, [qty]: 1, [price]: 1 } },
            ],
            as: 'soldItems',
          },
        },
        { $unwind: '$soldItems' },
        {
          $project: {
            day: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: `$${inspectionDate}`,
                timezone,
              },
            },
            amount: { $multiply: [`$soldItems.${qty}`, `$soldItems.${price}`] },
            soldUnits: `$soldItems.${qty}`,
          },
        },
        {
          $match: {
            $expr: { $in: [{ $substrBytes: ['$day', 0, 7] }, months] },
          },
        },
        {
          $group: {
            _id: '$day',
            amount: { $sum: '$amount' },
            soldUnits: { $sum: '$soldUnits' },
          },
        },
        { $sort: { _id: 1 } },
        { $project: { _id: 0, day: '$_id', amount: 1, soldUnits: 1 } },
      ])
      .maxTimeMS(10000)
      .toArray();
    return rows;
  }

  async outstanding(workspaceId: string): Promise<number> {
    const rows = await this.collection('settlements')
      .aggregate<{ total: number }>([
        {
          $match: {
            [field('settlements', 'workspaceId')]: workspaceId,
            [field('settlements', 'status')]: { $ne: 'voided' },
            [field('settlements', 'outstandingAmount')]: { $gt: 0 },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: `$${field('settlements', 'outstandingAmount')}` },
          },
        },
      ])
      .maxTimeMS(10000)
      .toArray();
    return rows[0]?.total ?? 0;
  }

  async receivedInMonth(
    workspaceId: string,
    timezone: string,
    month: string,
  ): Promise<number> {
    const p = (key: string) => field('storePayments', key);
    const from = new Date(month + '-01T00:00:00.000Z');
    from.setUTCDate(from.getUTCDate() - 1);
    const [year, number] = month.split('-').map(Number);
    const to = new Date(Date.UTC(year!, number!, 2));
    const [row] = await this.collection('storePayments')
      .aggregate<{ amount: number }>([
        {
          $match: {
            [p('workspaceId')]: workspaceId,
            [p('status')]: 'recorded',
            [p('paidAt')]: { $gte: from, $lt: to },
          },
        },
        {
          $match: {
            $expr: {
              $eq: [
                {
                  $dateToString: {
                    format: '%Y-%m',
                    date: '$' + p('paidAt'),
                    timezone,
                  },
                },
                month,
              ],
            },
          },
        },
        { $group: { _id: null, amount: { $sum: '$' + p('amount') } } },
      ])
      .maxTimeMS(10000)
      .toArray();
    return row?.amount ?? 0;
  }

  async consignedQty(workspaceId: string): Promise<number> {
    const rows = await this.collection('consignmentItems')
      .aggregate<{ total: number }>([
        {
          $match: {
            [field('consignmentItems', 'workspaceId')]: workspaceId,
            [field('consignmentItems', 'status')]: 'active',
            [field('consignmentItems', 'qtyRemainingAtStore')]: { $gt: 0 },
          },
        },
        {
          $group: {
            _id: null,
            total: {
              $sum: `$${field('consignmentItems', 'qtyRemainingAtStore')}`,
            },
          },
        },
      ])
      .maxTimeMS(10000)
      .toArray();
    return rows[0]?.total ?? 0;
  }

  async expiringBatches(workspaceId: string): Promise<number> {
    const now = new Date();
    const withinSevenDays = new Date(now.getTime() + 7 * 86400000);
    return this.collection('consignmentItems').countDocuments(
      {
        [field('consignmentItems', 'workspaceId')]: workspaceId,
        [field('consignmentItems', 'status')]: 'active',
        [field('consignmentItems', 'qtyRemainingAtStore')]: { $gt: 0 },
        [field('consignmentItems', 'expiryDate')]: { $lte: withinSevenDays },
      },
      { maxTimeMS: 10000 },
    );
  }

  async recentActivities(workspaceId: string): Promise<Activity[]> {
    const [settlements, consignments] = await Promise.all([
      this.collection('settlements')
        .find({
          [field('settlements', 'workspaceId')]: workspaceId,
          [field('settlements', 'status')]: { $ne: 'voided' },
        })
        .project({
          [field('settlements', 'settlementNo')]: 1,
          [field('settlements', 'totalPayable')]: 1,
          [field('settlements', 'createdAt')]: 1,
        })
        .sort({ [field('settlements', 'createdAt')]: -1 })
        .limit(4)
        .maxTimeMS(10000)
        .toArray(),
      this.collection('consignments')
        .find({
          [field('consignments', 'workspaceId')]: workspaceId,
          [field('consignments', 'status')]: 'confirmed',
        })
        .project({
          [field('consignments', 'documentNo')]: 1,
          [field('consignments', 'confirmedAt')]: 1,
        })
        .sort({ [field('consignments', 'confirmedAt')]: -1 })
        .limit(4)
        .maxTimeMS(10000)
        .toArray(),
    ]);
    const activities: Activity[] = [
      ...settlements.map((item) => ({
        type: 'sale' as const,
        title: `Penjualan #${String(item[field('settlements', 'settlementNo')])}`,
        occurredAt: item[field('settlements', 'createdAt')] as Date,
        amount: Number(item[field('settlements', 'totalPayable')] ?? 0),
      })),
      ...consignments.map((item) => ({
        type: 'consignment' as const,
        title: `Titip Produk #${String(item[field('consignments', 'documentNo')])}`,
        occurredAt: item[field('consignments', 'confirmedAt')] as Date,
      })),
    ];
    return activities
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
      .slice(0, 4);
  }
}
