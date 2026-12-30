import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Amount, SingaPay } from '@aliziodev/singapay';

export const webhookPath = '/api/v1/subscriptions/webhooks/singapay';
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
export function paymentFacts(value: unknown) {
  const row = object(value),
    transaction = object(row.transaction),
    payment = object(row.payment);
  const link = object(row.payment_link),
    nested = object(object(payment.additional_info).payment_link);
  const amount =
    transaction.amount ?? payment.amount ?? row.amount ?? row.total_amount;
  let valueAmount: number | null = null;
  try {
    const a = object(amount).value ?? amount;
    if (typeof a === 'string' || typeof a === 'number')
      valueAmount = Amount.from(a).value;
  } catch {
    /* Reject unknown shapes. */
  }
  return {
    reference: String(
      row.payment_link_reff_no ??
        link.reff_no ??
        nested.reff_no ??
        transaction.payment_link_reff_no ??
        payment.payment_link_reff_no ??
        '',
    ),
    linkId: String(
      row.payment_link_id ??
        link.id ??
        nested.id ??
        transaction.payment_link_id ??
        payment.payment_link_id ??
        '',
    ),
    accountId: String(
      row.account_id ??
        link.account_id ??
        transaction.account_id ??
        payment.account_id ??
        '',
    ),
    transactionId: String(
      transaction.reff_no ?? payment.reff_no ?? row.reff_no ?? '',
    ),
    amount: valueAmount,
    currency: String(object(amount).currency ?? row.currency ?? 'IDR'),
    status: String(
      transaction.status ?? payment.status ?? row.status ?? '',
    ).toLowerCase(),
  };
}
@Injectable()
export class SingaPayService {
  private readonly client: SingaPay | null;
  readonly accountId: string;
  constructor(config: ConfigService) {
    this.accountId = String(config.get('SINGAPAY_ACCOUNT_ID') ?? '').trim();
    const clientId = String(config.get('SINGAPAY_CLIENT_ID') ?? '').trim();
    const clientSecret = String(
      config.get('SINGAPAY_CLIENT_SECRET') ?? '',
    ).trim();
    const apiKey = String(config.get('SINGAPAY_API_KEY') ?? '').trim();
    this.client =
      config.get('SINGAPAY_ENABLED') === 'true' &&
      this.accountId &&
      clientId &&
      clientSecret &&
      apiKey
        ? new SingaPay({
            environment:
              config.get<'sandbox' | 'production'>('SINGAPAY_ENVIRONMENT') ??
              'sandbox',
            clientId,
            clientSecret,
            apiKey,
            accountId: this.accountId,
            timeoutMs: 15000,
            retry: { times: 0 },
            webhooks: {
              secrets: String(config.get('SINGAPAY_HMAC_KEY') ?? '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            },
          })
        : null;
  }
  get configured() {
    return this.client !== null;
  }
  private requireClient() {
    if (!this.client)
      throw new ServiceUnavailableException(
        'Pembayaran SingaPay belum dikonfigurasi.',
      );
    return this.client;
  }
  async create(reference: string, amount: number) {
    const response = await this.requireClient().paymentLinks.create({
      reff_no: reference,
      payment_link_type: 'total',
      total_amount: amount,
      max_usage: 1,
    });
    const data = object(response.data),
      url = String(data.payment_url ?? data.checkout_url ?? '');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new ServiceUnavailableException(
        'Tautan pembayaran belum tersedia.',
      );
    }
    const linkId = String(data.id ?? data.payment_link_id ?? '');
    if (parsed.protocol !== 'https:' || !/^\d+$/.test(linkId))
      throw new ServiceUnavailableException(
        'Tautan pembayaran belum dapat diverifikasi.',
      );
    return { url, linkId };
  }
  async paid(reference: string, linkId: string, amount: number) {
    const client = this.requireClient();
    if (!/^\d+$/.test(linkId))
      throw new ServiceUnavailableException(
        'Identitas pembayaran belum tersedia.',
      );
    const linkResponse = await client.paymentLinks.find(Number(linkId));
    const link = object(linkResponse.data);
    let linkAmount: number | null = null;
    try {
      linkAmount = Amount.from(link.total_amount as string | number).value;
    } catch {
      /* Fail closed. */
    }
    if (
      String(link.id) !== linkId ||
      String(link.reff_no) !== reference ||
      String(link.account_id) !== this.accountId ||
      linkAmount !== amount
    )
      throw new ServiceUnavailableException(
        'Identitas tautan pembayaran tidak sesuai.',
      );
    for (let page = 1; page <= 5; page++) {
      const response = await client.paymentLinkHistories.list(undefined, {
        amount,
        status: 'paid',
        per_page: 100,
        page,
        sort_by: 'id',
        sort_order: 'desc',
      });
      const found = (response.items ?? [])
        .map(paymentFacts)
        .find(
          (f) =>
            f.reference === reference &&
            (!f.linkId || f.linkId === linkId) &&
            f.amount === amount &&
            f.currency === 'IDR' &&
            f.status === 'paid' &&
            f.transactionId &&
            (!f.accountId || f.accountId === this.accountId),
        );
      if (found) return found;
      const pagination = object(object(response.raw).pagination);
      const current = Number(pagination.currentPage ?? pagination.current_page);
      const last = Number(pagination.totalPages ?? pagination.last_page);
      if (current !== page || !Number.isSafeInteger(last) || last < page)
        throw new ServiceUnavailableException(
          'Riwayat pembayaran belum dapat dipastikan.',
        );
      if (page >= last) return null;
    }
    throw new ServiceUnavailableException(
      'Riwayat pembayaran masih perlu diperiksa.',
    );
  }
  async recover(reference: string, amount: number) {
    const response = await this.requireClient().paymentLinks.list();
    const matches = (response.items ?? [])
      .map(object)
      .filter((row) => row.reff_no === reference);
    if (matches.length !== 1) return null;
    const row = matches[0]!;
    let actual: number | null = null;
    try {
      actual = Amount.from(row.total_amount as string | number).value;
    } catch {
      /* Fail closed. */
    }
    const linkId = String(row.id ?? ''),
      url = String(row.payment_url ?? '');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (
      actual !== amount ||
      String(row.account_id) !== this.accountId ||
      !/^\d+$/.test(linkId) ||
      parsed.protocol !== 'https:'
    )
      return null;
    return { linkId, url };
  }
  async verify(
    raw: string,
    headers: Record<string, string | string[] | undefined>,
  ) {
    try {
      return await this.requireClient().verifyWebhook(
        raw,
        headers,
        webhookPath,
      );
    } catch {
      throw new UnauthorizedException('Signature pembayaran tidak valid.');
    }
  }
}
