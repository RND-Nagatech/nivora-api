import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import mongoose from 'mongoose';

test('bootstrap module loads under native ESM without starting MongoDB', async () => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/nivora_test_disabled';
  const connection = mock.method(mongoose, 'createConnection', () => {
    throw new Error('Unit tests must never open a database.');
  });
  try {
    const module = await import('../src/bootstrap.js');
    assert.equal(typeof module.bootstrap, 'function');
    assert.equal(connection.mock.callCount(), 0);
  } finally {
    connection.mock.restore();
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
  }
});
