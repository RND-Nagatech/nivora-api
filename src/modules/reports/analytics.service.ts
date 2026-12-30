import {
  BadRequestException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AnalyticsRepository,
  type ReportPeriod,
} from './analytics.repository.js';
import { ReportsRepository } from './reports.repository.js';
import { dashboardMonth } from './reports.service.js';

export const reportKinds = [
  'sales-stores',
  'sales-products',
  'destroyed',
  'consignments',
  'undelivered',
  'low-stores',
  'top-stores',
] as const;
export type ReportKind = (typeof reportKinds)[number];

function localMonth(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  return (
    parts.find((p) => p.type === 'year')!.value +
    '-' +
    parts.find((p) => p.type === 'month')!.value
  );
}

function localDate(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return ['year', 'month', 'day']
    .map((type) => parts.find((p) => p.type === type)!.value)
    .join('-');
}

// Convert local midnight to an instant, including zones with non-hour offsets.
function monthStart(year: number, month: number, timezone: string): Date {
  const target = Date.UTC(year, month - 1, 1);
  let instant = target;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  for (let n = 0; n < 4; n++) {
    const p = Object.fromEntries(
      formatter.formatToParts(new Date(instant)).map((x) => [x.type, x.value]),
    );
    const represented = Date.UTC(
      +p.year!,
      +p.month! - 1,
      +p.day!,
      +p.hour!,
      +p.minute!,
      +p.second!,
    );
    const delta = target - represented;
    instant += delta;
    if (!delta) break;
  }
  return new Date(instant);
}
export function reportPeriod(month: string, timezone: string): ReportPeriod {
  const [year, number] = month.split('-').map(Number);
  return {
    from: monthStart(year!, number!, timezone),
    to:
      number === 12
        ? monthStart(year! + 1, 1, timezone)
        : monthStart(year!, number! + 1, timezone),
  };
}

type Row = {
  id: string;
  name: string;
  quantity: number;
  amount: number;
  unit?: string;
  remaining?: number;
  returned?: number;
  destroyed?: number;
  reason?: string | null;
  lastDate?: string | null;
  paid?: number;
  outstanding?: number;
};

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly repository: AnalyticsRepository,
    private readonly owners: ReportsRepository,
  ) {}

  async report(
    userId: string,
    kind: string,
    selectedMonth?: string,
    storeId?: string,
    productId?: string,
  ) {
    if (!(reportKinds as readonly string[]).includes(kind))
      throw new BadRequestException('Jenis laporan tidak valid.');
    for (const id of [storeId, productId]) {
      if (
        id !== undefined &&
        (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id))
      ) {
        throw new BadRequestException('Kode filter tidak valid.');
      }
    }
    if (kind === 'receivables' && productId)
      throw new BadRequestException(
        'Filter produk tidak tersedia untuk tagihan.',
      );
    if (selectedMonth !== undefined && typeof selectedMonth !== 'string')
      throw new BadRequestException('Bulan tidak valid.');
    const workspace = await this.owners.findOwnerWorkspace(userId);
    const timezone = workspace?.timezone ?? 'Asia/Jakarta';
    const month = dashboardMonth(
      selectedMonth ?? localMonth(new Date(), timezone),
    );
    const period = reportPeriod(month, timezone);
    const summary = {
      documents: 0,
      units: 0,
      amount: 0,
      products: 0,
      stores: 0,
      destroyed: 0,
      destroyedValue: 0,
      paid: 0,
      outstanding: 0,
      statusCounts: { confirmed: 0, draft: 0, voided: 0 },
    };
    const result = {
      kind,
      month,
      workspaceReady: !!workspace,
      businessName: workspace?.businessName ?? null,
      filters: { store: storeId ?? null, product: productId ?? null },
      summary,
      rows: [] as Row[],
    };
    if (!workspace) return result;
    try {
      const stores = await this.repository.stores(workspace.id, storeId);
      const names = new Map(stores.map((s) => [s.id, s.name]));
      const storeName = (id: string) => names.get(id) ?? id;
      if (storeId) result.filters.store = storeName(storeId);
      if (productId) {
        result.filters.product =
          (await this.repository.productName(workspace.id, productId)) ??
          productId;
      }
      if (kind === 'consignments') {
        const groups = await this.repository.consignments(
          workspace.id,
          period,
          storeId,
          productId,
        );
        const byStatus = new Map<string, Row>();
        for (const g of groups) {
          if (
            g.status !== 'confirmed' &&
            g.status !== 'draft' &&
            g.status !== 'voided'
          )
            continue;
          summary.statusCounts[g.status] += g.documents;
          const row = byStatus.get(g.status) ?? {
            id: g.status,
            name: g.status,
            quantity: 0,
            amount: 0,
          };
          row.quantity += g.units;
          row.amount += g.value;
          byStatus.set(g.status, row);
          summary.documents += g.documents;
          // Draft and voided documents have no posted stock value.
          if (g.status === 'confirmed') {
            summary.units += g.units;
            summary.amount += g.value;
          }
        }
        result.rows = [...byStatus.values()];
      } else if (kind === 'undelivered') {
        const last = await this.repository.lastDeliveries(
          workspace.id,
          period.to,
          productId,
        );
        result.rows = stores
          .filter(
            (s) =>
              s.active &&
              s.createdAt < period.to &&
              (!storeId || s.id === storeId) &&
              (!last.has(s.id) || last.get(s.id)! < period.from),
          )
          .map((s) => ({
            id: s.id,
            name: s.name,
            quantity: 0,
            amount: 0,
            lastDate: last.has(s.id)
              ? localDate(last.get(s.id)!, timezone)
              : null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        summary.stores = result.rows.length;
      } else if (kind === 'receivables') {
        const groups = await this.repository.settlements(
          workspace.id,
          period,
          storeId,
        );
        result.rows = groups.map((g) => ({
          id: g._id,
          name: storeName(g._id),
          quantity: 0,
          amount: g.amount,
          paid: g.paid,
          outstanding: g.outstanding,
        }));
        summary.amount = groups.reduce((a, g) => a + g.amount, 0);
        summary.paid = groups.reduce((a, g) => a + g.paid, 0);
        summary.outstanding = groups.reduce((a, g) => a + g.outstanding, 0);
      } else {
        const groups = await this.repository.inspections(
          workspace.id,
          period,
          storeId,
          productId,
        );
        if (kind === 'destroyed') {
          groups.push(
            ...(await this.repository.returnedDisposals(
              workspace.id,
              period,
              storeId,
              productId,
            )),
          );
        }
        const products = new Set(
          groups.filter((g) => g.sold > 0).map((g) => g.productId),
        );
        summary.products = products.size;
        summary.units = groups.reduce((a, g) => a + g.sold, 0);
        summary.amount = groups.reduce((a, g) => a + g.amount, 0);
        summary.destroyed = groups.reduce((a, g) => a + g.destroyed, 0);
        summary.destroyedValue = groups.reduce(
          (a, g) => a + g.destroyedValue,
          0,
        );
        const rows = new Map<string, Row>();
        const byProduct = kind === 'sales-products' || kind === 'destroyed';
        for (const g of groups) {
          if (kind === 'destroyed' && g.destroyed <= 0) continue;
          if (
            kind !== 'destroyed' &&
            !g.sold &&
            !(byProduct && (g.remaining || g.returned || g.destroyed))
          )
            continue;
          const id =
            kind === 'destroyed'
              ? g.productId + ':' + (g.reason ?? '')
              : byProduct
                ? g.productId
                : g.storeId;
          const row = rows.get(id) ?? {
            id,
            name: byProduct ? g.productName : storeName(g.storeId),
            quantity: 0,
            amount: 0,
            unit: byProduct ? g.unit : undefined,
            remaining: 0,
            returned: 0,
            destroyed: 0,
            reason: kind === 'destroyed' ? g.reason : undefined,
          };
          row.quantity += kind === 'destroyed' ? g.destroyed : g.sold;
          row.amount += kind === 'destroyed' ? g.destroyedValue : g.amount;
          row.returned! += g.returned;
          row.destroyed! += g.destroyed;
          rows.set(id, row);
        }
        if (kind === 'sales-products') {
          const remaining = await this.repository.latestRemaining(
            workspace.id,
            period,
            storeId,
            productId,
          );
          for (const row of rows.values())
            row.remaining = remaining.get(row.id) ?? 0;
        }
        if (kind === 'low-stores' || kind === 'top-stores') {
          for (const s of stores) {
            if (
              s.active &&
              s.createdAt < period.to &&
              (!storeId || s.id === storeId) &&
              !rows.has(s.id)
            ) {
              rows.set(s.id, {
                id: s.id,
                name: s.name,
                quantity: 0,
                amount: 0,
              });
            }
          }
        }
        result.rows = [...rows.values()].sort(
          (a, b) =>
            (kind === 'low-stores'
              ? a.quantity - b.quantity
              : b.quantity - a.quantity) || a.name.localeCompare(b.name),
        );
      }
      return result;
    } catch (e) {
      if (e instanceof Error && e.message === 'REPORT_TOO_LARGE') {
        throw new UnprocessableEntityException({
          code: 'REPORT_TOO_LARGE',
          message:
            'Laporan terlalu besar. Gunakan filter toko untuk memperkecil hasil.',
        });
      }
      throw e;
    }
  }
}
