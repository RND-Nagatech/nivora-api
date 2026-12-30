import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  contractFor,
  type EntityName,
} from '../../database/persistence/collection-contracts.js';
import { physicalField as f } from '../../database/persistence/document-mapper.js';

export type ReportPeriod = { from: Date; to: Date };
export type InspectionGroup = {
  storeId: string;
  productId: string;
  productName: string;
  unit: string;
  reason: string | null;
  sold: number;
  remaining: number;
  returned: number;
  destroyed: number;
  amount: number;
  destroyedValue: number;
};
export type ReportStore = {
  id: string;
  name: string;
  active: boolean;
  createdAt: Date;
};
export type ConsignmentGroup = {
  storeId: string;
  status: string;
  documents: number;
  units: number;
  value: number;
};

@Injectable()
export class AnalyticsRepository {
  constructor(@InjectConnection() private readonly connection: Connection) {}
  private collection(entity: EntityName) {
    return this.connection.collection(contractFor(entity).collection);
  }

  async stores(workspaceId: string, storeId?: string): Promise<ReportStore[]> {
    const rows = await this.collection('stores')
      .find({
        [f('stores', 'workspaceId')]: workspaceId,
        ...(storeId ? { [f('stores', '_id')]: storeId } : {}),
      })
      .project({
        [f('stores', '_id')]: 1,
        [f('stores', 'name')]: 1,
        [f('stores', 'status')]: 1,
        [f('stores', 'createdAt')]: 1,
      })
      .limit(10001)
      .maxTimeMS(10000)
      .toArray();
    if (rows.length > 10000) throw new Error('REPORT_TOO_LARGE');
    return rows.map((r) => ({
      id: String(r[f('stores', '_id')]),
      name: String(r[f('stores', 'name')]),
      active: r[f('stores', 'status')] === 'active',
      createdAt: (r[f('stores', 'createdAt')] as Date) ?? new Date(0),
    }));
  }

  async productName(
    workspaceId: string,
    productId: string,
  ): Promise<string | null> {
    const row = await this.collection('products').findOne(
      {
        [f('products', 'workspaceId')]: workspaceId,
        [f('products', '_id')]: productId,
      },
      { projection: { [f('products', 'name')]: 1 }, maxTimeMS: 10000 },
    );
    return row ? String(row[f('products', 'name')]) : null;
  }

  async inspections(
    workspaceId: string,
    period: ReportPeriod,
    storeId?: string,
    productId?: string,
  ): Promise<InspectionGroup[]> {
    const h = (key: string) => f('inspections', key);
    const i = (key: string) => f('inspectionItems', key);
    const match = {
      [h('workspaceId')]: workspaceId,
      [h('status')]: 'confirmed',
      [h('inspectionDate')]: { $gte: period.from, $lt: period.to },
      ...(storeId ? { [h('storeId')]: storeId } : {}),
    };
    const rows = await this.collection('inspections')
      .aggregate<any>([
        { $match: match },
        {
          $lookup: {
            from: contractFor('inspectionItems').collection,
            let: { code: '$' + h('_id') },
            pipeline: [
              {
                $match: {
                  [i('workspaceId')]: workspaceId,
                  ...(productId ? { [i('productId')]: productId } : {}),
                  $expr: { $eq: ['$' + i('inspectionId'), '$$code'] },
                },
              },
            ],
            as: 'items',
          },
        },
        { $unwind: '$items' },
        {
          $group: {
            _id: {
              storeId: '$' + h('storeId'),
              productId: '$items.' + i('productId'),
              reason: { $ifNull: ['$items.' + i('destructionReason'), null] },
            },
            productName: { $first: '$items.' + i('productNameSnapshot') },
            unit: { $first: '$items.' + i('unitSnapshot') },
            sold: { $sum: '$items.' + i('qtySold') },
            remaining: { $sum: '$items.' + i('qtyRemainAtStore') },
            returned: { $sum: '$items.' + i('qtyReturned') },
            destroyed: { $sum: '$items.' + i('qtyDestroyed') },
            amount: {
              $sum: {
                $multiply: [
                  '$items.' + i('qtySold'),
                  '$items.' + i('unitPriceSnapshot'),
                ],
              },
            },
            destroyedValue: {
              $sum: {
                $multiply: [
                  '$items.' + i('qtyDestroyed'),
                  '$items.' + i('unitPriceSnapshot'),
                ],
              },
            },
          },
        },
        { $limit: 10001 },
      ])
      .maxTimeMS(15000)
      .toArray();
    if (rows.length > 10000) throw new Error('REPORT_TOO_LARGE');
    return rows.map((r) => ({
      ...r._id,
      productName: r.productName,
      unit: r.unit,
      sold: r.sold,
      remaining: r.remaining,
      returned: r.returned,
      destroyed: r.destroyed,
      amount: r.amount,
      destroyedValue: r.destroyedValue,
    }));
  }

  async returnedDisposals(
    workspaceId: string,
    period: ReportPeriod,
    storeId?: string,
    productId?: string,
  ): Promise<InspectionGroup[]> {
    const i = (key: string) => f('inspectionItems', key);
    const rows = await this.collection('inspectionItems')
      .aggregate<any>([
        {
          $match: {
            [i('workspaceId')]: workspaceId,
            [i('returnDisposition')]: 'discard',
            [i('returnReceivedAt')]: { $gte: period.from, $lt: period.to },
            ...(storeId ? { [i('storeId')]: storeId } : {}),
            ...(productId ? { [i('productId')]: productId } : {}),
          },
        },
        {
          $group: {
            _id: {
              storeId: '$' + i('storeId'),
              productId: '$' + i('productId'),
              reason: '$' + i('returnDisposalReason'),
            },
            productName: { $first: '$' + i('productNameSnapshot') },
            unit: { $first: '$' + i('unitSnapshot') },
            destroyed: { $sum: '$' + i('returnDisposedQty') },
            destroyedValue: {
              $sum: {
                $multiply: [
                  '$' + i('returnDisposedQty'),
                  '$' + i('unitPriceSnapshot'),
                ],
              },
            },
          },
        },
        { $limit: 10001 },
      ])
      .maxTimeMS(15000)
      .toArray();
    if (rows.length > 10000) throw new Error('REPORT_TOO_LARGE');
    return rows.map((r) => ({
      ...r._id,
      productName: r.productName,
      unit: r.unit,
      sold: 0,
      remaining: 0,
      returned: 0,
      destroyed: r.destroyed,
      amount: 0,
      destroyedValue: r.destroyedValue,
    }));
  }

  // A batch may be inspected several times in a month. Its remaining
  // quantity is a snapshot, so only its latest inspection contributes.
  async latestRemaining(
    workspaceId: string,
    period: ReportPeriod,
    storeId?: string,
    productId?: string,
  ): Promise<Map<string, number>> {
    const h = (key: string) => f('inspections', key);
    const i = (key: string) => f('inspectionItems', key);
    const rows = await this.collection('inspections')
      .aggregate<{ _id: string; quantity: number }>([
        {
          $match: {
            [h('workspaceId')]: workspaceId,
            [h('status')]: 'confirmed',
            [h('inspectionDate')]: { $gte: period.from, $lt: period.to },
            ...(storeId ? { [h('storeId')]: storeId } : {}),
          },
        },
        {
          $lookup: {
            from: contractFor('inspectionItems').collection,
            let: { code: '$' + h('_id') },
            pipeline: [
              {
                $match: {
                  [i('workspaceId')]: workspaceId,
                  ...(productId ? { [i('productId')]: productId } : {}),
                  $expr: { $eq: ['$' + i('inspectionId'), '$$code'] },
                },
              },
            ],
            as: 'items',
          },
        },
        { $unwind: '$items' },
        {
          $sort: {
            [h('inspectionDate')]: 1,
            [h('confirmedAt')]: 1,
            [h('_id')]: 1,
          },
        },
        {
          $group: {
            _id: '$items.' + i('consignmentItemId'),
            product: { $last: '$items.' + i('productId') },
            quantity: { $last: '$items.' + i('qtyRemainAtStore') },
          },
        },
        { $group: { _id: '$product', quantity: { $sum: '$quantity' } } },
        { $limit: 10001 },
      ])
      .maxTimeMS(15000)
      .toArray();
    if (rows.length > 10000) throw new Error('REPORT_TOO_LARGE');
    return new Map(rows.map((r) => [r._id, r.quantity]));
  }

  async consignments(
    workspaceId: string,
    period: ReportPeriod,
    storeId?: string,
    productId?: string,
  ): Promise<ConsignmentGroup[]> {
    const h = (key: string) => f('consignments', key);
    const i = (key: string) => f('consignmentItems', key);
    const rows = await this.collection('consignments')
      .aggregate<any>([
        {
          $match: {
            [h('workspaceId')]: workspaceId,
            [h('status')]: { $in: ['confirmed', 'draft', 'voided'] },
            [h('consignmentDate')]: { $gte: period.from, $lt: period.to },
            ...(storeId ? { [h('storeId')]: storeId } : {}),
          },
        },
        {
          $lookup: {
            from: contractFor('consignmentItems').collection,
            let: { code: '$' + h('_id') },
            pipeline: [
              {
                $match: {
                  [i('workspaceId')]: workspaceId,
                  ...(productId ? { [i('productId')]: productId } : {}),
                  $expr: { $eq: ['$' + i('consignmentId'), '$$code'] },
                },
              },
              {
                $group: {
                  _id: null,
                  units: { $sum: '$' + i('qtyPlaced') },
                  value: {
                    $sum: {
                      $multiply: [
                        '$' + i('qtyPlaced'),
                        '$' + i('unitPriceSnapshot'),
                      ],
                    },
                  },
                },
              },
            ],
            as: 'totals',
          },
        },
        ...(productId ? [{ $match: { 'totals.0': { $exists: true } } }] : []),
        {
          $group: {
            _id: { storeId: '$' + h('storeId'), status: '$' + h('status') },
            documents: { $sum: 1 },
            units: { $sum: { $ifNull: [{ $first: '$totals.units' }, 0] } },
            value: { $sum: { $ifNull: [{ $first: '$totals.value' }, 0] } },
          },
        },
        { $limit: 10001 },
      ])
      .maxTimeMS(15000)
      .toArray();
    if (rows.length > 10000) throw new Error('REPORT_TOO_LARGE');
    return rows.map((r) => ({
      ...r._id,
      documents: r.documents,
      units: r.units,
      value: r.value,
    }));
  }

  async lastDeliveries(
    workspaceId: string,
    until: Date,
    productId?: string,
  ): Promise<Map<string, Date>> {
    const h = (key: string) => f('consignments', key);
    const i = (key: string) => f('consignmentItems', key);
    const rows = await this.collection('consignments')
      .aggregate<{ _id: string; date: Date }>([
        {
          $match: {
            [h('workspaceId')]: workspaceId,
            [h('status')]: 'confirmed',
            [h('consignmentDate')]: { $lt: until },
          },
        },
        ...(productId
          ? [
              {
                $lookup: {
                  from: contractFor('consignmentItems').collection,
                  let: { code: '$' + h('_id') },
                  pipeline: [
                    {
                      $match: {
                        [i('workspaceId')]: workspaceId,
                        [i('productId')]: productId,
                        $expr: { $eq: ['$' + i('consignmentId'), '$$code'] },
                      },
                    },
                    { $limit: 1 },
                  ],
                  as: 'matching',
                },
              },
              { $match: { 'matching.0': { $exists: true } } },
            ]
          : []),
        {
          $group: {
            _id: '$' + h('storeId'),
            date: { $max: '$' + h('consignmentDate') },
          },
        },
        { $limit: 10001 },
      ])
      .maxTimeMS(15000)
      .toArray();
    if (rows.length > 10000) throw new Error('REPORT_TOO_LARGE');
    return new Map(rows.map((r) => [r._id, r.date]));
  }

  async settlements(
    workspaceId: string,
    period: ReportPeriod,
    storeId?: string,
  ) {
    const s = (key: string) => f('settlements', key);
    const rows = await this.collection('settlements')
      .aggregate<{
        _id: string;
        amount: number;
        paid: number;
        outstanding: number;
      }>([
        {
          $match: {
            [s('workspaceId')]: workspaceId,
            [s('status')]: { $ne: 'voided' },
            [s('createdAt')]: { $gte: period.from, $lt: period.to },
            ...(storeId ? { [s('storeId')]: storeId } : {}),
          },
        },
        {
          $group: {
            _id: '$' + s('storeId'),
            amount: { $sum: '$' + s('totalPayable') },
            paid: { $sum: '$' + s('paidAmount') },
            outstanding: { $sum: '$' + s('outstandingAmount') },
          },
        },
        { $limit: 10001 },
      ])
      .maxTimeMS(15000)
      .toArray();
    if (rows.length > 10000) throw new Error('REPORT_TOO_LARGE');
    return rows;
  }
}
