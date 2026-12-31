import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  sessionSlotDecision,
  type ActiveSessionSlot,
} from '../src/modules/auth/session-slots.js';

const slot = (id: string, day: number, deviceId?: string): ActiveSessionSlot => ({
  _id: id,
  ...(deviceId ? { deviceId } : {}),
  createdAt: new Date(Date.UTC(2026, 11, day)),
  expiresAt: new Date(Date.UTC(2027, 0, day + 20)),
});

test('re-login pada HP yang sama mengganti slotnya sendiri tanpa menambah hitungan', () => {
  const active = [slot('s1', 1, 'device-a'), slot('s2', 2, 'device-b')];
  const decision = sessionSlotDecision(active, 3, 'device-a');
  assert.deepEqual(decision, { allowed: true, replaceIds: ['s1'] });
});

test('perangkat yang sama dengan beberapa sesi aktif mengganti semuanya sekaligus', () => {
  const active = [
    slot('s1', 1, 'device-a'),
    slot('s2', 2, 'device-a'),
    slot('s3', 3, 'device-a'),
  ];
  const decision = sessionSlotDecision(active, 3, 'device-a');
  assert.deepEqual(decision, {
    allowed: true,
    replaceIds: ['s1', 's2', 's3'],
  });
});

test('perangkat berbeda di bawah batas tidak memicu pengeluaran sesi', () => {
  const active = [slot('s1', 1, 'device-a'), slot('s2', 2, 'device-b')];
  const decision = sessionSlotDecision(active, 3, 'device-c');
  assert.equal(decision.allowed, true);
  assert.deepEqual(decision.replaceIds, []);
  assert.equal(decision.kickId, undefined);
});

test('batas tercapai: perangkat baru mengeluarkan sesi yang paling lama', () => {
  const active = [
    slot('s1', 1, 'device-a'),
    slot('s2', 2, 'device-b'),
    slot('s3', 3, 'device-c'),
  ];
  const decision = sessionSlotDecision(active, 3, 'device-d');
  assert.equal(decision.allowed, true);
  assert.equal(decision.kickId, 's1');
  assert.deepEqual(decision.replaceIds, []);
});

test('sesi lama tanpa identitas perangkat dihitung per sesi dan dikeluarkan lebih dulu', () => {
  const active = [
    slot('legacy-1', 5), // tanpa deviceId, lebih baru dari device-a
    slot('s1', 1, 'device-a'),
    slot('s2', 2, 'device-b'),
  ];
  const decision = sessionSlotDecision(active, 3, 'device-c');
  // Legacy diprioritaskan meskipun bukan yang paling lama secara waktu.
  assert.equal(decision.kickId, 'legacy-1');
});

test('penggantian perangkat yang sama tidak pernah menghitung sesi lain sebagai slot baru', () => {
  const active = [
    slot('s1', 1, 'device-a'),
    slot('s2', 2, 'device-b'),
    slot('s3', 3, 'device-c'),
  ];
  const decision = sessionSlotDecision(active, 3, 'device-b');
  assert.deepEqual(decision, { allowed: true, replaceIds: ['s2'] });
});

test('tanpa batas paket (undefined/0) semua login diizinkan tanpa pengeluaran', () => {
  const active = [
    slot('s1', 1, 'device-a'),
    slot('s2', 2, 'device-b'),
    slot('s3', 3, 'device-c'),
    slot('s4', 4, 'device-d'),
  ];
  for (const max of [undefined, 0]) {
    const decision = sessionSlotDecision(active, max, 'device-e');
    assert.equal(decision.allowed, true);
    assert.equal(decision.kickId, undefined);
  }
});

test('klien lama tanpa installationId tetap dihitung dan dikeluarkan paling lama saat penuh', () => {
  const active = [
    slot('s1', 1, 'device-a'),
    slot('s2', 2, 'device-b'),
    slot('s3', 3, 'device-c'),
  ];
  const decision = sessionSlotDecision(active, 3, undefined);
  assert.equal(decision.allowed, true);
  assert.equal(decision.kickId, 's1');
});

test('pengeluaran tidak pernah memilih sesi perangkat yang sedang masuk', () => {
  const active = [
    slot('s1', 1, 'device-a'),
    slot('s2', 2, 'device-b'),
    slot('s3', 3, 'device-c'),
  ];
  const decision = sessionSlotDecision(active, 3, 'device-a');
  assert.equal(decision.kickId, undefined);
  assert.deepEqual(decision.replaceIds, ['s1']);
});
