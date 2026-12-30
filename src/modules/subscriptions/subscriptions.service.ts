import {
  ConflictException,
  Injectable,
  NotFoundException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  newPhysicalDocument,
  physicalField as f,
  toPhysicalDocument,
} from '../../database/persistence/document-mapper.js';
import { SubscriptionsRepository } from './subscriptions.repository.js';
import { SingaPayService } from './singapay.service.js';
import { addBillingPeriod, subscriptionAccess } from './subscription-policy.js';

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly repository: SubscriptionsRepository,
    private readonly provider: SingaPayService,
  ) {}
  async current(userId: string) {
    const workspace = await this.repository.workspace(userId);
    const plans = await this.repository.plans();
    if (!workspace)
      return {
        workspaceReady: false,
        plans,
        subscription: null,
        invoices: [],
        checkoutAvailable: this.provider.configured,
      };
    const { subscription, plans: catalog } =
      await this.repository.ensure(workspace);
    const access = subscriptionAccess(subscription);
    const plan = catalog.find((p) => p._id === subscription.planCode);
    return {
      workspaceReady: true,
      plans: catalog,
      checkoutAvailable: this.provider.configured,
      subscription: {
        planKey: plan?.planKey ?? null,
        planName: plan?.name ?? null,
        status: access.status,
        allowed: access.allowed,
        daysRemaining: access.daysRemaining,
        trialEndsAt: subscription.trialEndsAt,
        currentPeriodEnd: access.endsAt,
        billingCycle: subscription.billingCycle,
      },
      invoices: await this.repository.invoices(workspace.id),
    };
  }
  async assertAccess(userId: string) {
    const workspace = await this.repository.workspace(userId);
    if (!workspace) return;
    const { subscription } = await this.repository.ensure(workspace);
    if (!subscriptionAccess(subscription).allowed)
      throw new HttpException(
        {
          code: 'SUBSCRIPTION_REQUIRED',
          message: 'Masa akses berakhir. Pilih paket untuk melanjutkan.',
        },
        402,
      );
  }
  async assertFeature(userId: string, feature: string) {
    const workspace = await this.repository.workspace(userId);
    if (!workspace)
      throw new HttpException(
        {
          code: 'SUBSCRIPTION_REQUIRED',
          message: 'Siapkan profil usaha terlebih dahulu.',
        },
        402,
      );
    const { subscription, plans } = await this.repository.ensure(workspace);
    const plan = plans.find((p) => p._id === subscription.planCode);
    if (
      !subscriptionAccess(subscription).allowed ||
      !Array.isArray(plan?.entitlements) ||
      !plan.entitlements.includes(feature)
    )
      throw new HttpException(
        {
          code: 'FEATURE_NOT_INCLUDED',
          message: 'Fitur ini memerlukan paket yang sesuai.',
        },
        402,
      );
    return { allowed: true };
  }
  async can(userId: string, feature: string): Promise<boolean> {
    const workspace = await this.repository.workspace(userId);
    if (!workspace) return false;
    const { subscription, plans } = await this.repository.ensure(workspace);
    const plan = plans.find((p) => p._id === subscription.planCode);
    return (
      subscriptionAccess(subscription).allowed &&
      Array.isArray(plan?.entitlements) &&
      plan.entitlements.includes(feature)
    );
  }
  async checkout(
    userId: string,
    key: string,
    cycle: 'monthly' | 'annual',
    operationKey: string,
  ) {
    if (!this.provider.configured)
      throw new ServiceUnavailableException(
        'Pembayaran SingaPay belum dikonfigurasi.',
      );
    const workspace = await this.repository.workspace(userId);
    if (!workspace)
      throw new ConflictException('Siapkan profil usaha terlebih dahulu.');
    const { subscription, plans } = await this.repository.ensure(workspace);
    const plan = plans.find((p) => p.planKey === key && p.isActive === true);
    if (!plan || key === 'free')
      throw new NotFoundException('Paket berbayar tidak ditemukan.');
    const amount = Number(
      cycle === 'annual' ? plan.annualPrice : plan.monthlyPrice,
    );
    if (!Number.isSafeInteger(amount) || amount <= 0)
      throw new ServiceUnavailableException('Harga paket belum tersedia.');
    const hash = createHash('sha256')
      .update(JSON.stringify({ key, cycle }))
      .digest('hex');
    const existing = (await this.repository.invoices(workspace.id)).find(
      (i) => i.operationKey === operationKey,
    );
    if (existing) {
      if (existing.requestHash !== hash)
        throw new ConflictException('Kunci transaksi sudah digunakan.');
      return existing;
    }
    const access = subscriptionAccess(subscription);
    if (
      access.allowed &&
      subscription.status !== 'trialing' &&
      subscription.planCode !== plan._id
    ) {
      const currentPlan = plans.find((p) => p._id === subscription.planCode);
      if (Number(currentPlan?.monthlyPrice ?? 0) > Number(plan.monthlyPrice))
        throw new ConflictException(
          'Paket lebih rendah dapat dipilih setelah periode aktif berakhir.',
        );
    }
    const id = await this.repository.codes.next(
      'subscriptionInvoices',
      workspace.id,
    );
    const now = new Date();
    const start =
      access.allowed &&
      subscription.status !== 'trialing' &&
      subscription.planCode === plan._id
        ? access.endsAt!
        : now;
    const invoice = {
      _id: id,
      workspaceId: workspace.id,
      subscriptionId: subscription._id,
      planCode: plan._id,
      invoiceNo: id,
      planNameSnapshot: plan.name,
      planVersionSnapshot: plan.version,
      periodStart: start,
      periodEnd: addBillingPeriod(start, cycle),
      amount,
      currency: 'IDR',
      dueDate: new Date(now.getTime() + 86400000),
      status: 'creating',
      operationKey,
      requestHash: hash,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.repository.insertInvoice(invoice);
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      )
        throw new ConflictException(
          'Masih ada pembayaran yang sedang diproses. Periksa riwayat pembayaran.',
        );
      throw error;
    }
    // Unknown provider outcomes stay creating. Never issue a second link automatically.
    const link = await this.provider.create(id, amount);
    await this.repository.updateInvoice(id, workspace.id, 'creating', {
      status: 'pending',
      paymentUrl: link.url,
      providerReference: link.linkId,
    });
    return (await this.repository.invoice(workspace.id, id))!;
  }
  async invoiceById(id: string) {
    return this.repository.invoiceById(id);
  }
  async syncInvoice(invoice: Record<string, unknown>) {
    if (
      invoice.status !== 'pending' ||
      typeof invoice.providerReference !== 'string'
    )
      return invoice;
    const paid = await this.provider.paid(
      String(invoice._id),
      invoice.providerReference,
      Number(invoice.amount),
    );
    if (!paid) return invoice;
    const session = await this.repository.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const currentRow = await this.repository
          .collection('subscriptions')
          .findOne(
            {
              [f('subscriptions', '_id')]: String(invoice.subscriptionId),
              [f('subscriptions', 'workspaceId')]: invoice.workspaceId,
            },
            { session },
          );
        if (!currentRow) throw new Error('Subscription missing');
        const currentEnd = currentRow[f('subscriptions', 'currentPeriodEnd')];
        const paidThrough =
          currentRow[f('subscriptions', 'status')] === 'active' &&
          currentEnd instanceof Date &&
          currentEnd > new Date()
            ? currentEnd
            : new Date();
        const cycle =
          invoice.periodEnd instanceof Date &&
          invoice.periodStart instanceof Date &&
          invoice.periodEnd.getTime() - invoice.periodStart.getTime() >
            40 * 86400000
            ? 'annual'
            : 'monthly';
        const end = addBillingPeriod(paidThrough, cycle);
        const start = new Date();
        const changed = await this.repository
          .collection('subscriptionInvoices')
          .updateOne(
            {
              [f('subscriptionInvoices', '_id')]: invoice._id,
              [f('subscriptionInvoices', 'workspaceId')]: invoice.workspaceId,
              [f('subscriptionInvoices', 'status')]: 'pending',
            },
            {
              $set: toPhysicalDocument('subscriptionInvoices', {
                status: 'paid',
                periodStart: start,
                periodEnd: end,
                updatedAt: new Date(),
              }),
            },
            { session },
          );
        if (!changed.modifiedCount) return;
        const code = await this.repository.codes.next(
          'subscriptionPayments',
          String(invoice.workspaceId),
        );
        await this.repository.collection('subscriptionPayments').insertOne(
          newPhysicalDocument('subscriptionPayments', {
            _id: code,
            workspaceId: invoice.workspaceId,
            invoiceId: invoice._id,
            provider: 'singapay',
            providerReference: paid.transactionId,
            merchantAccountId: this.provider.accountId,
            amount: invoice.amount,
            currency: 'IDR',
            status: 'paid',
            paidAt: new Date(),
            verifiedAt: new Date(),
            createdAt: new Date(),
            updatedAt: new Date(),
          }),
          { session },
        );
        const updated = await this.repository
          .collection('subscriptions')
          .updateOne(
            {
              [f('subscriptions', '_id')]: String(invoice.subscriptionId),
              [f('subscriptions', 'workspaceId')]: invoice.workspaceId,
            },
            {
              $set: toPhysicalDocument('subscriptions', {
                planCode: invoice.planCode,
                status: 'active',
                currentPeriodStart: start,
                currentPeriodEnd: end,
                billingCycle: cycle,
                updatedAt: new Date(),
              }),
            },
            { session },
          );
        if (!updated.matchedCount) throw new Error('Subscription missing');
      });
    } finally {
      await session.endSession();
    }
    return (await this.repository.invoice(
      String(invoice.workspaceId),
      String(invoice._id),
    ))!;
  }
  async sync(userId: string) {
    const workspace = await this.repository.workspace(userId);
    if (workspace)
      for (const invoice of await this.repository.invoices(workspace.id)) {
        if (invoice.status === 'creating') {
          const link = await this.provider.recover(
            String(invoice._id),
            Number(invoice.amount),
          );
          if (link)
            await this.repository.updateInvoice(
              String(invoice._id),
              workspace.id,
              'creating',
              {
                status: 'pending',
                paymentUrl: link.url,
                providerReference: link.linkId,
              },
            );
        } else if (invoice.status === 'pending')
          await this.syncInvoice(invoice);
      }
    return this.current(userId);
  }
}
