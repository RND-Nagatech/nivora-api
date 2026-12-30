import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { BusinessCodes } from '../../database/persistence/business-codes.js';
import {
  contractFor,
  type EntityName,
} from '../../database/persistence/collection-contracts.js';
import {
  physicalField as f,
  newPhysicalDocument,
  toLogicalDocument,
  toPhysicalDocument,
} from '../../database/persistence/document-mapper.js';
import { DAY_MS, TRIAL_DAYS } from './subscription-policy.js';

@Injectable()
export class SubscriptionsRepository {
  readonly codes: BusinessCodes;
  constructor(@InjectConnection() readonly connection: Connection) {
    this.codes = new BusinessCodes(connection);
  }
  collection(entity: EntityName) {
    return this.connection.collection(contractFor(entity).collection);
  }
  async workspace(userId: string) {
    const row = await this.collection('workspaces').findOne(
      { [f('workspaces', 'ownerUserId')]: userId },
      { maxTimeMS: 5000 },
    );
    return row
      ? {
          id: String(row[f('workspaces', '_id')]),
          createdAt: row[f('workspaces', 'createdAt')] as Date | undefined,
        }
      : null;
  }
  async plans() {
    const rows = await this.collection('subscriptionPlans')
      .find({ [f('subscriptionPlans', 'isActive')]: true })
      .maxTimeMS(5000)
      .toArray();
    return rows
      .map((row) => toLogicalDocument('subscriptionPlans', row))
      .sort((a, b) => Number(a.monthlyPrice) - Number(b.monthlyPrice));
  }
  private indexesCheckedAt = 0;
  async assertIndexes() {
    if (Date.now() - this.indexesCheckedAt < 30000) return;
    try {
      for (const [entity, key] of [
        ['subscriptionPlans', f('subscriptionPlans', 'planKey')],
        ['subscriptions', f('subscriptions', 'workspaceId')],
        ['subscriptionInvoices', f('subscriptionInvoices', '_id')],
      ] as const) {
        const indexes = await this.collection(entity)
          .listIndexes({ maxTimeMS: 5000 })
          .toArray();
        if (
          !indexes.some(
            (i) =>
              i.unique === true &&
              Object.keys(i.key).length === 1 &&
              i.key[key] === 1 &&
              !i.partialFilterExpression,
          )
        )
          throw new Error('index');
      }
      const invoiceIndexes = await this.collection('subscriptionInvoices')
        .listIndexes({ maxTimeMS: 5000 })
        .toArray();
      if (
        !invoiceIndexes.some(
          (i) =>
            i.name === 'one_open_subscription_invoice' && i.unique === true,
        )
      )
        throw new Error('index');
      this.indexesCheckedAt = Date.now();
    } catch {
      throw new ServiceUnavailableException({
        code: 'SUBSCRIPTION_SETUP_REQUIRED',
      });
    }
  }
  async ensure(workspace: { id: string; createdAt?: Date }) {
    await this.assertIndexes();
    const plans = await this.plans();
    const pro = plans.find((p) => p.planKey === 'pro');
    if (!pro)
      throw new ServiceUnavailableException({
        code: 'SUBSCRIPTION_SETUP_REQUIRED',
      });
    // Existing workspaces receive the full trial when first enrolled.
    const start = new Date();
    const initial = newPhysicalDocument('subscriptions', {
      workspaceId: workspace.id,
      planCode: pro._id,
      billingCycle: 'monthly',
      status: 'trialing',
      trialEndsAt: new Date(start.getTime() + TRIAL_DAYS * DAY_MS),
      currentPeriodStart: start,
      currentPeriodEnd: new Date(start.getTime() + TRIAL_DAYS * DAY_MS),
      usageVersion: 0,
      createdAt: start,
      updatedAt: start,
    });
    try {
      const { [f('subscriptions', 'workspaceId')]: _scope, ...onInsert } =
        initial;
      await this.collection('subscriptions').updateOne(
        { [f('subscriptions', 'workspaceId')]: workspace.id },
        { $setOnInsert: onInsert },
        { upsert: true, maxTimeMS: 5000 },
      );
    } catch (error) {
      if (!(
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      ))
        throw error;
    }
    const row = await this.collection('subscriptions').findOne(
      { [f('subscriptions', 'workspaceId')]: workspace.id },
      { maxTimeMS: 5000 },
    );
    if (!row)
      throw new ServiceUnavailableException('Langganan belum tersedia.');
    return { subscription: toLogicalDocument('subscriptions', row), plans };
  }
  async invoices(workspaceId: string) {
    const rows = await this.collection('subscriptionInvoices')
      .find({ [f('subscriptionInvoices', 'workspaceId')]: workspaceId })
      .sort({ [f('subscriptionInvoices', 'createdAt')]: -1 })
      .limit(20)
      .maxTimeMS(5000)
      .toArray();
    return rows.map((row) => toLogicalDocument('subscriptionInvoices', row));
  }
  async insertInvoice(data: Record<string, unknown>) {
    const doc = newPhysicalDocument('subscriptionInvoices', data);
    await this.collection('subscriptionInvoices').insertOne(doc);
  }
  async invoice(workspaceId: string, id: string) {
    const row = await this.collection('subscriptionInvoices').findOne({
      [f('subscriptionInvoices', 'workspaceId')]: workspaceId,
      [f('subscriptionInvoices', '_id')]: id,
    });
    return row ? toLogicalDocument('subscriptionInvoices', row) : null;
  }
  async invoiceById(id: string) {
    const row = await this.collection('subscriptionInvoices').findOne({
      [f('subscriptionInvoices', '_id')]: id,
    });
    return row ? toLogicalDocument('subscriptionInvoices', row) : null;
  }
  async updateInvoice(
    id: string,
    workspaceId: string,
    status: string,
    changes: Record<string, unknown>,
  ) {
    return this.collection('subscriptionInvoices').updateOne(
      {
        [f('subscriptionInvoices', '_id')]: id,
        [f('subscriptionInvoices', 'workspaceId')]: workspaceId,
        [f('subscriptionInvoices', 'status')]: status,
      },
      {
        $set: toPhysicalDocument('subscriptionInvoices', {
          ...changes,
          updatedAt: new Date(),
        }),
      },
    );
  }
}
