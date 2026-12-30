import type { InspectionBatchDto } from './inspections.dto.js';

export class InspectionRuleError extends Error {}
export function businessToday(timezone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  return ['year', 'month', 'day']
    .map((k) => parts.find((p) => p.type === k)!.value)
    .join('-');
}
export function expiryDay(value: unknown): string {
  if (!(value instanceof Date) || Number.isNaN(value.getTime()))
    throw new InspectionRuleError('INVALID_BATCH');
  // Product calendar dates are stored at UTC midnight, not timestamps of expiry events.
  return value.toISOString().slice(0, 10);
}
export function dayOffset(today: string, amount: number): Date {
  return new Date(
    new Date(today + 'T00:00:00.000Z').getTime() + amount * 86400000,
  );
}
export function validateAllocation(
  available: number,
  price: number,
  input: InspectionBatchDto,
) {
  const quantities = [
    input.sold,
    input.remaining,
    input.returned,
    input.destroyed,
    input.variance,
  ];
  if (
    !Number.isSafeInteger(available) ||
    available < 1 ||
    !Number.isSafeInteger(price) ||
    price < 1 ||
    quantities.some((q) => !Number.isSafeInteger(q) || q < 0) ||
    quantities.reduce((a, b) => a + b, 0) !== available
  )
    throw new InspectionRuleError('INVALID_ALLOCATION');
  if (input.destroyed > 0 && !input.destructionReason?.trim())
    throw new InspectionRuleError('DESTRUCTION_REASON_REQUIRED');
  if (input.variance > 0 && !input.notes?.trim())
    throw new InspectionRuleError('VARIANCE_REASON_REQUIRED');
  const amount = input.sold * price;
  if (!Number.isSafeInteger(amount))
    throw new InspectionRuleError('AMOUNT_OVERFLOW');
  return amount;
}
