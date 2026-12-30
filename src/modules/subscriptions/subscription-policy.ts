export const DAY_MS = 86_400_000;
export const TRIAL_DAYS = 14;
export const planDefaults = [
  {
    planKey: 'free',
    name: 'Free',
    monthlyPrice: 0,
    annualPrice: 0,
    limits: {
      activeStores: 2,
      activeProducts: 10,
      newConsignmentsPerMonth: 10,
      printsPerMonth: 5,
      reportHistoryDays: 90,
    },
    entitlements: ['core', 'reminders', 'maps', 'inspection', 'settlement'],
  },
  {
    planKey: 'personal',
    name: 'Personal',
    monthlyPrice: 29000,
    annualPrice: 290000,
    limits: { activeStores: 10, activeProducts: 100 },
    entitlements: [
      'core',
      'reminders',
      'maps',
      'inspection',
      'settlement',
      'printing',
      'reports',
      'pdf',
      'history',
    ],
  },
  {
    planKey: 'pro',
    name: 'Pro',
    monthlyPrice: 59000,
    annualPrice: 590000,
    limits: { activeStores: 30, activeProducts: 300, devices: 3 },
    entitlements: [
      'core',
      'reminders',
      'maps',
      'inspection',
      'settlement',
      'printing',
      'reports',
      'pdf',
      'history',
      'analytics',
      'excel',
      'advancedFilters',
      'workspaceLogo',
    ],
  },
] as const;

export function subscriptionAccess(
  row: Record<string, unknown>,
  now = new Date(),
) {
  const status = String(row.status ?? '');
  const end = status === 'trialing' ? row.trialEndsAt : row.currentPeriodEnd;
  const date =
    end instanceof Date ? end : typeof end === 'string' ? new Date(end) : null;
  const valid = date !== null && Number.isFinite(date.getTime()) && date > now;
  const allowed =
    (status === 'trialing' || status === 'active' || status === 'cancelled') &&
    valid;
  return {
    allowed,
    status: allowed ? status : 'expired',
    endsAt: date,
    daysRemaining: allowed
      ? Math.ceil((date!.getTime() - now.getTime()) / DAY_MS)
      : 0,
  };
}

export function addBillingPeriod(start: Date, cycle: 'monthly' | 'annual') {
  const result = new Date(start);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + (cycle === 'annual' ? 12 : 1));
  const last = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, last));
  return result;
}
