import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authIndexFailure } from '../src/scripts/auth-index-diagnostic.js';

test('auth index diagnostics identify the failed step without leaking MongoDB values', () => {
  const message = authIndexFailure(
    'createIndex',
    'tm_user',
    'auth_email_unique',
    {
      name: 'MongoServerError',
      code: 11000,
      codeName: 'DuplicateKey',
      message: 'E11000 duplicate key: owner@example.com mongodb://secret',
    },
  );
  assert.match(message, /createIndex\/tm_user\/auth_email_unique/);
  assert.match(message, /11000/);
  assert.match(message, /nilai duplikat/);
  assert(!message.includes('owner@example.com'));
  assert(!message.includes('mongodb://secret'));
});
