import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addBillingPeriod,
  DAY_MS,
  subscriptionAccess,
  TRIAL_DAYS,
} from '../src/modules/subscriptions/subscription-policy.js';
import { paymentFacts } from '../src/modules/subscriptions/singapay.service.js';

test('trial expires at the exact boundary and cannot extend itself', () => {
  const start = new Date('2026-12-01T00:00:00Z');
  const end = new Date(start.getTime() + TRIAL_DAYS * DAY_MS);
  const row = { status: 'trialing', trialEndsAt: end };
  assert.equal(subscriptionAccess(row, start).daysRemaining, 14);
  assert.equal(
    subscriptionAccess(row, new Date(end.getTime() - 1)).allowed,
    true,
  );
  assert.equal(subscriptionAccess(row, end).allowed, false);
  assert.equal(
    subscriptionAccess({ status: 'active', currentPeriodEnd: null }, start)
      .allowed,
    false,
  );
});

test('calendar billing clamps month and leap-year boundaries', () => {
  assert.equal(
    addBillingPeriod(new Date('2028-01-31T12:00:00Z'), 'monthly').toISOString(),
    '2028-02-29T12:00:00.000Z',
  );
  assert.equal(
    addBillingPeriod(new Date('2028-02-29T12:00:00Z'), 'annual').toISOString(),
    '2029-02-28T12:00:00.000Z',
  );
});

test('payment history reference is separate from transaction reference', () => {
  const facts = paymentFacts({
    reff_no: 'transaction',
    payment_link_reff_no: 'invoice',
    amount: '29000.00',
    status: 'paid',
  });
  assert.equal(facts.reference, 'invoice');
  assert.equal(facts.transactionId, 'transaction');
  assert.equal(facts.amount, 29000);
  assert.equal(facts.status, 'paid');
});
