// Runs the actual HTTP API against an isolated, temporary local replica set.
// No project .env, existing database, Firebase, Resend or user account is used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  cp,
  mkdtemp,
  mkdir,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporary = await mkdtemp(join(tmpdir(), 'nivora-feature-audit-'));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
}
async function stop(child) {
  if (!child?.pid || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([once(child, 'exit'), sleep(8000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}
const results = [];
async function check(name, action) {
  await action();
  results.push(name);
  console.log('PASS ' + name);
}
let mongo, api, connection;
let serverOutput = '';
const databasePort = await freePort();
const apiPort = await freePort();
const uri = `mongodb://127.0.0.1:${databasePort}/nivora_audit?replicaSet=nivoraAudit`;
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: String(apiPort),
  MONGODB_URI: uri,
  LOG_LEVEL: 'error',
  SWAGGER_ENABLED: 'false',
  MEDIA_STORAGE_DRIVER: 'local',
  FCM_ENABLED: 'false',
  RESEND_API_KEY: '',
  RESEND_FROM_EMAIL: 'NIVORA Audit <audit@example.test>',
  RESEND_TEST_RECIPIENT: '',
  PASSWORD_RESET_OTP_TTL_MINUTES: '5',
  PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: '60',
};
let deliveredOtp;
let httpRequests = 0;
const fixtures = {};
async function runIndex(script) {
  const child = spawn(
    process.execPath,
    [join(temporary, 'dist/scripts', script)],
    { cwd: temporary, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout.on('data', (b) => (output += b));
  child.stderr.on('data', (b) => (output += b));
  const [code] = await once(child, 'exit');
  if (code !== 0)
    throw new Error('Index fixture gagal ' + script + ': ' + output);
}
async function request(
  path,
  { method = 'GET', token, data, key, form, status = 200 } = {},
) {
  httpRequests++;
  const response = await fetch(`http://127.0.0.1:${apiPort}/api/v1${path}`, {
    method,
    headers: {
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(data ? { 'content-type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: form ?? (data ? JSON.stringify(data) : undefined),
    signal: AbortSignal.timeout(10000),
  });
  const body = response.status === 204 ? null : await response.json();
  assert.equal(
    response.status,
    status,
    method + ' ' + path + ' ' + JSON.stringify(body?.error ?? {}),
  );
  if (status >= 400) return body.error;
  if (response.status === 204) return null;
  assert(body && Object.hasOwn(body, 'data'), 'Missing data envelope ' + path);
  return body.data;
}
const password = 'AuditSecret123!';
const nextPassword = 'AuditChanged456!';
const resetPassword = 'AuditRecovered789!';
const user = 'owner-a@example.test';
const day = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());
const date = (offset) =>
  new Date(new Date(day + 'T00:00:00.000Z').getTime() + offset * 86400000)
    .toISOString()
    .slice(0, 10);
let a, b, workspace, store, product, consignment, batchId;
try {
  await cp(join(root, 'dist'), join(temporary, 'dist'), { recursive: true });
  await writeFile(join(temporary, 'package.json'), '{"type":"module"}');
  await symlink(
    join(root, 'node_modules'),
    join(temporary, 'node_modules'),
    'dir',
  );
  await mkdir(join(temporary, 'db'));
  mongo = spawn(
    process.env.MONGOD_BINARY || 'mongod',
    [
      '--dbpath',
      join(temporary, 'db'),
      '--port',
      String(databasePort),
      '--bind_ip',
      '127.0.0.1',
      '--replSet',
      'nivoraAudit',
      '--nounixsocket',
      '--logpath',
      join(temporary, 'mongod.log'),
    ],
    { stdio: 'ignore' },
  );
  mongo.on('error', () => {});
  let mongoError;
  for (let n = 0; n < 80; n++) {
    try {
      connection = mongoose.createConnection(
        `mongodb://127.0.0.1:${databasePort}/admin?directConnection=true`,
        { serverSelectionTimeoutMS: 300 },
      );
      await connection.asPromise();
      mongoError = null;
      break;
    } catch (error) {
      mongoError = error;
      await connection?.close().catch(() => {});
      await sleep(100);
    }
  }
  if (mongoError)
    throw new Error(
      'Replica set audit gagal dimulai. Pastikan mongod tersedia.',
    );
  await connection.db.admin().command({
    replSetInitiate: {
      _id: 'nivoraAudit',
      members: [{ _id: 0, host: `127.0.0.1:${databasePort}` }],
    },
  });
  for (let n = 0; n < 100; n++) {
    const hello = await connection.db.admin().command({ hello: 1 });
    if (hello.isWritablePrimary) break;
    await sleep(100);
  }
  await connection.close();
  connection = mongoose.createConnection(uri, {
    serverSelectionTimeoutMS: 3000,
  });
  await connection.asPromise();
  for (const script of [
    'setup-auth-indexes.js',
    'setup-catalog-indexes.js',
    'setup-consignment-indexes.js',
    'setup-inspection-indexes.js',
    'setup-push-indexes.js',
  ])
    await runIndex(script);
  const entry = `import {ResendMailService} from './dist/modules/auth/resend-mail.service.js';
    ResendMailService.prototype.send=async function(_to,otp){process.send?.({otp});};
    const {bootstrap}=await import('./dist/bootstrap.js');await bootstrap();`;
  api = spawn(process.execPath, ['--input-type=module', '--eval', entry], {
    cwd: temporary,
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  api.on('message', (message) => {
    if (message?.otp) deliveredOtp = message.otp;
  });
  api.stdout.on('data', (b) => (serverOutput += b));
  api.stderr.on('data', (b) => (serverOutput += b));
  for (let n = 0; n < 100; n++) {
    try {
      await request('/health/ready');
      break;
    } catch (error) {
      if (n === 99 || api.exitCode !== null)
        throw new Error('API audit belum siap. ' + serverOutput.slice(-3500));
      await sleep(100);
    }
  }
  const { LEGAL_VERSION } = await import(
    join(temporary, 'dist/modules/auth/legal-version.js')
  );
  const { collectionContracts } = await import(
    join(temporary, 'dist/database/persistence/collection-contracts.js')
  );
  const { physicalField } = await import(
    join(temporary, 'dist/database/persistence/document-mapper.js')
  );
  await check('health and protected-route authentication', async () => {
    assert.equal((await request('/health/live')).service, 'nivora-api');
    for (const path of [
      '/stores',
      '/products',
      '/reports/dashboard',
      '/reminders',
      '/subscriptions/current',
      '/inspections/batches',
    ])
      await request(path, { status: 401 });
  });
  await check(
    'register and login without implicit account authentication',
    async () => {
      for (const email of [user, 'owner-b@example.test']) {
        const result = await request('/auth/register', {
          method: 'POST',
          data: {
            name: 'Audit Owner',
            email,
            password,
            passwordConfirmation: password,
            acceptedTerms: true,
            termsVersion: LEGAL_VERSION,
          },
          status: 201,
        });
        assert(result.user._id);
        assert(!result.accessToken);
        assert(!result.user.passwordHash);
      }
      a = await request('/auth/login', {
        method: 'POST',
        data: { identifier: user, password },
      });
      b = await request('/auth/login', {
        method: 'POST',
        data: { identifier: 'owner-b@example.test', password },
      });
      assert(a.accessToken && b.accessToken);
    },
  );
  await check('refresh rotates credentials and rejects replay', async () => {
    const old = a.refreshToken;
    a = await request('/auth/refresh', {
      method: 'POST',
      data: { refreshToken: old },
    });
    await request('/auth/refresh', {
      method: 'POST',
      data: { refreshToken: old },
      status: 401,
    });
  });
  await check('canonical empty states before workspace setup', async () => {
    assert.deepEqual(
      (await request('/stores', { token: a.accessToken })).items,
      [],
    );
    assert.equal(
      (await request('/reports/dashboard', { token: a.accessToken }))
        .workspaceReady,
      false,
    );
    assert.deepEqual(
      (await request('/inspections/batches', { token: a.accessToken })).items,
      [],
    );
    assert.deepEqual(
      (await request('/reminders', { token: a.accessToken })).items,
      [],
    );
    assert.equal(
      (await request('/subscriptions/current', { token: a.accessToken }))
        .workspaceReady,
      false,
    );
    for (const path of [
      '/stores',
      '/products',
      '/consignments',
      '/reports/dashboard',
      '/reminders',
      '/subscriptions/current',
    ]) {
      fixtures['empty' + path] = await request(path, { token: a.accessToken });
    }
    await request('/workspaces', {
      method: 'POST',
      token: b.accessToken,
      data: { businessName: 'Usaha Akun Lain' },
      status: 201,
    });
  });
  await check('workspace and receipt identity settings', async () => {
    workspace = (
      await request('/workspaces', {
        method: 'POST',
        token: a.accessToken,
        data: { businessName: 'Usaha Audit' },
        status: 201,
      })
    ).workspace;
    assert(workspace._id);
    await request('/workspaces/current', {
      method: 'PATCH',
      token: a.accessToken,
      data: { businessName: 'Usaha Audit Updated', address: 'Alamat Audit' },
    });
    await request('/workspaces/current/receipt', {
      method: 'PATCH',
      token: a.accessToken,
      data: {
        displayName: 'Struk Audit',
        phone: '081234567890',
        address: 'Alamat Audit',
        footerText: 'Terima kasih',
      },
    });
    assert.equal(
      (await request('/workspaces/current', { token: a.accessToken })).workspace
        .businessName,
      'Usaha Audit Updated',
    );
  });
  await check(
    'store create, list, search and full contact fields',
    async () => {
      store = await request('/stores', {
        method: 'POST',
        token: a.accessToken,
        data: {
          name: 'Toko Audit',
          picName: 'PIC Audit',
          phone: '081234567890',
          addressText: 'Bandung',
        },
        status: 201,
      });
      const list = await request('/stores?search=Toko', {
        token: a.accessToken,
      });
      assert.equal(list.items.length, 1);
      assert.equal(list.items[0].picName, 'PIC Audit');
      assert.deepEqual(
        (await request('/stores?search=TidakAda', { token: a.accessToken }))
          .items,
        [],
      );
      await request('/stores/' + store._id, {
        method: 'PATCH',
        token: a.accessToken,
        data: { notes: 'Catatan Audit' },
      });
    },
  );
  await check('product catalog and initial owner stock', async () => {
    product = await request('/products', {
      method: 'POST',
      token: a.accessToken,
      data: {
        name: 'Produk Audit',
        sku: 'AUD-1',
        unit: 'pcs',
        productionDate: date(-2),
        expiryDate: date(1),
        initialStock: 100,
        baseReferencePrice: 8000,
      },
      status: 201,
    });
    assert(product._id);
    assert.equal(product.ownerAvailableQty, 100);
    await request('/products/' + product._id, {
      token: b.accessToken,
      status: 404,
    });
    await request('/stores/' + store._id, {
      token: b.accessToken,
      status: 404,
    });
  });
  await check(
    'product photo upload/read is private and round-trips bytes',
    async () => {
      const bytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII=',
        'base64',
      );
      const form = new FormData();
      form.append(
        'photo',
        new Blob([bytes], { type: 'image/png' }),
        'audit.png',
      );
      await request('/products/' + product._id + '/photo', {
        method: 'POST',
        token: a.accessToken,
        form,
        status: 201,
      });
      const response = await fetch(
        `http://127.0.0.1:${apiPort}/api/v1/products/${product._id}/photo`,
        { headers: { authorization: 'Bearer ' + a.accessToken } },
      );
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    },
  );
  await check(
    'consignment draft/confirmation and idempotent stock posting',
    async () => {
      consignment = await request('/consignments', {
        method: 'POST',
        token: a.accessToken,
        key: 'audit-consignment',
        data: {
          storeId: store._id,
          consignmentDate: day + 'T00:00:00.000Z',
          mode: 'draft',
          items: [{ productId: product._id, qty: 10 }],
        },
        status: 201,
      });
      assert.equal(
        (await request('/products/' + product._id, { token: a.accessToken }))
          .ownerAvailableQty,
        100,
      );
      const confirmed = () =>
        request('/consignments/' + consignment._id + '/confirm', {
          method: 'POST',
          token: a.accessToken,
          key: 'audit-confirm',
          status: 201,
        });
      await confirmed();
      await confirmed();
      assert.equal(
        (await request('/products/' + product._id, { token: a.accessToken }))
          .ownerAvailableQty,
        90,
      );
      const receipt = await request(
        '/consignments/' + consignment._id + '/receipt',
        { token: a.accessToken },
      );
      assert.equal(receipt.businessName, 'Struk Audit');
      batchId = (
        await request('/inspections/batches?expiry=tomorrow', {
          token: a.accessToken,
        })
      ).items[0].id;
      assert(
        (await request('/reminders', { token: a.accessToken })).items.some(
          (i) => i.id === batchId,
        ),
      );
    },
  );
  await check(
    'inspection, concurrent identical retries and settlement totals',
    async () => {
      const batch = await request('/inspections/batches/' + batchId, {
        token: a.accessToken,
      });
      const data = {
        storeId: store._id,
        items: [
          {
            batchId,
            version: batch.version,
            sold: 6,
            returned: 1,
            destroyed: 2,
            remaining: 1,
            variance: 0,
            destructionReason: 'Rusak',
          },
        ],
      };
      const post = () =>
        request('/inspections', {
          method: 'POST',
          token: a.accessToken,
          key: 'audit-inspection',
          data,
          status: 201,
        });
      const [one, two] = await Promise.all([post(), post()]);
      assert.equal(one.id, two.id);
      await request('/inspections', {
        method: 'POST',
        token: a.accessToken,
        key: 'audit-stale',
        data,
        status: 409,
      });
      await request('/inspections/batches/' + batchId, {
        token: b.accessToken,
        status: 404,
      });
      const home = await request('/reports/dashboard', {
        token: a.accessToken,
      });
      assert.equal(home.totalSales, 48000);
      assert.equal(home.outstanding, 48000);
      assert.equal(home.consignedQty, 1);
    },
  );
  await check(
    'physical return receipt adds owner stock only once',
    async () => {
      const items = (
        await request('/inspections/returns', { token: a.accessToken })
      ).items;
      assert.equal(items.length, 1);
      assert.equal(
        (await request('/products/' + product._id, { token: a.accessToken }))
          .ownerAvailableQty,
        90,
      );
      const receive = () =>
        request('/inspections/returns/' + items[0].id + '/receive', {
          method: 'POST',
          token: a.accessToken,
          data: { disposition: 'restock' },
          status: 201,
        });
      await Promise.all([receive(), receive()]);
      assert.equal(
        (await request('/products/' + product._id, { token: a.accessToken }))
          .ownerAvailableQty,
        91,
      );
      assert.deepEqual(
        (await request('/inspections/returns', { token: a.accessToken })).items,
        [],
      );
    },
  );
  await check(
    'all eight report routes use actual posted transaction data',
    async () => {
      for (const kind of [
        'sales-stores',
        'sales-products',
        'destroyed',
        'consignments',
        'undelivered',
        'low-stores',
        'top-stores',
        'receivables',
      ]) {
        const report = await request('/reports/analytics/' + kind, {
          token: a.accessToken,
        });
        assert.equal(report.kind, kind);
        assert(Array.isArray(report.rows));
        if (kind === 'destroyed') assert.equal(report.summary.destroyed, 2);
        if (kind === 'receivables')
          assert.equal(report.summary.outstanding, 48000);
        fixtures['/reports/analytics/' + kind] = report;
      }
      await request('/consignments/' + consignment._id + '/void', {
        method: 'POST',
        token: a.accessToken,
        data: { reason: 'Audit' },
        status: 409,
      });
    },
  );
  await check(
    'catalog edits preserve historical price snapshots and filters',
    async () => {
      await request('/products/' + product._id, {
        method: 'PATCH',
        token: a.accessToken,
        data: { name: 'Produk Audit Updated', baseReferencePrice: 9500 },
      });
      const detail = await request('/consignments/' + consignment._id, {
        token: a.accessToken,
      });
      assert.equal(detail.items[0].unitPriceSnapshot, 8000);
      const filtered = await request(
        '/reports/analytics/sales-products?storeId=' +
          store._id +
          '&productId=' +
          product._id,
        { token: a.accessToken },
      );
      assert.equal(filtered.summary.amount, 48000);
      for (const path of [
        '/stores',
        '/products/' + product._id,
        '/consignments',
        '/consignments/' + consignment._id,
        '/consignments/' + consignment._id + '/receipt',
        '/consignments/options',
        '/reports/dashboard',
        '/reminders',
        '/subscriptions/current',
        '/workspaces/current',
        '/inspections/stores',
        '/inspections/batches',
        '/inspections/batches/' + batchId,
      ]) {
        fixtures[path] = await request(path, { token: a.accessToken });
      }
    },
  );
  await check(
    'failed stock confirmation preserves one draft without inventory posting',
    async () => {
      const before = await request('/products/' + product._id, {
        token: a.accessToken,
      });
      const attempt = await request('/consignments', {
        method: 'POST',
        token: a.accessToken,
        key: 'audit-no-stock',
        data: {
          storeId: store._id,
          consignmentDate: day + 'T00:00:00.000Z',
          mode: 'confirmed',
          items: [{ productId: product._id, qty: 1000 }],
        },
        status: 409,
      });
      assert(attempt.code);
      assert.equal(
        (await request('/products/' + product._id, { token: a.accessToken }))
          .ownerAvailableQty,
        before.ownerAvailableQty,
      );
      const retry = () =>
        request('/consignments', {
          method: 'POST',
          token: a.accessToken,
          key: 'audit-no-stock',
          data: {
            storeId: store._id,
            consignmentDate: day + 'T00:00:00.000Z',
            mode: 'confirmed',
            items: [{ productId: product._id, qty: 1000 }],
          },
          status: 409,
        });
      await retry();
      const list = await request('/consignments', { token: a.accessToken });
      assert.equal(list.total, 2);
      assert.equal(
        list.items.filter((row) => row.status === 'draft').length,
        1,
      );
      assert.equal(list.summary.totalConsignments, 1);
    },
  );
  await check(
    'push disabled is explicit and unregister remains safe',
    async () => {
      await request('/notifications/devices', {
        method: 'POST',
        token: a.accessToken,
        data: { token: 'a'.repeat(150), platform: 'android' },
        status: 503,
      });
      await request('/notifications/devices', {
        method: 'DELETE',
        token: a.accessToken,
        status: 204,
      });
    },
  );
  await check(
    'change-password rejects reuse and revokes old sessions',
    async () => {
      await request('/auth/change-password', {
        method: 'POST',
        token: a.accessToken,
        data: {
          currentPassword: password,
          newPassword: password,
          newPasswordConfirmation: password,
        },
        status: 409,
      });
      await request('/auth/change-password', {
        method: 'POST',
        token: a.accessToken,
        data: {
          currentPassword: password,
          newPassword: nextPassword,
          newPasswordConfirmation: nextPassword,
        },
        status: 204,
      });
      await request('/auth/me', { token: a.accessToken, status: 401 });
      a = await request('/auth/login', {
        method: 'POST',
        data: { identifier: user, password: nextPassword },
      });
    },
  );
  await check(
    'forgot password, OTP verification and reset without external mail',
    async () => {
      const accepted = await request('/auth/forgot-password', {
        method: 'POST',
        data: { email: user },
      });
      assert.equal(accepted.resendAfterSeconds, 60);
      await request('/auth/forgot-password', {
        method: 'POST',
        data: { email: user },
        status: 429,
      });
      for (let n = 0; n < 20 && !deliveredOtp; n++) await sleep(20);
      assert.match(deliveredOtp, /^\d{6}$/);
      const reset = await request('/auth/verify-reset-otp', {
        method: 'POST',
        data: { email: user, otp: deliveredOtp },
      });
      await request('/auth/reset-password', {
        method: 'POST',
        data: {
          resetToken: reset.resetToken,
          newPassword: nextPassword,
          passwordConfirmation: nextPassword,
        },
        status: 409,
      });
      await request('/auth/reset-password', {
        method: 'POST',
        data: {
          resetToken: reset.resetToken,
          newPassword: resetPassword,
          passwordConfirmation: resetPassword,
        },
      });
      await request('/auth/me', { token: a.accessToken, status: 401 });
      a = await request('/auth/login', {
        method: 'POST',
        data: { identifier: user, password: resetPassword },
      });
    },
  );
  await check(
    'account erasure removes owned business data and private local media',
    async () => {
      const scopeEntities = [
        'products',
        'stores',
        'consignments',
        'consignmentItems',
        'inspections',
        'inspectionItems',
        'settlements',
        'stockMovements',
      ];
      const count = (entity) =>
        connection.db
          .collection(collectionContracts[entity].collection)
          .countDocuments({
            [physicalField(entity, 'workspaceId')]: workspace._id,
          });
      for (const entity of scopeEntities)
        assert(
          (await count(entity)) > 0,
          entity + ' fixture missing before erasure',
        );
      assert((await readdir(join(temporary, 'uploads/products'))).length > 0);
      await request('/auth/delete-account', {
        method: 'POST',
        token: a.accessToken,
        data: { password: resetPassword, confirmation: 'HAPUS AKUN' },
        status: 204,
      });
      await request('/auth/me', { token: a.accessToken, status: 401 });
      for (const entity of scopeEntities)
        assert.equal(await count(entity), 0, entity + ' not erased');
      assert.equal(
        await connection.db
          .collection(collectionContracts.workspaces.collection)
          .countDocuments({
            [physicalField('workspaces', '_id')]: workspace._id,
          }),
        0,
      );
      assert.equal(
        (await readdir(join(temporary, 'uploads/products'))).length,
        0,
      );
      assert.equal(
        await connection.db
          .collection('tm_user')
          .countDocuments({ email: user }),
        0,
      );
    },
  );
  await check('logout revokes the remaining audit session', async () => {
    await request('/auth/logout', {
      method: 'POST',
      data: { refreshToken: b.refreshToken },
      status: 204,
    });
    await request('/auth/me', { token: b.accessToken, status: 401 });
  });
  await mkdir(join(root, '../flutter_apk/test/fixtures'), { recursive: true });
  await writeFile(
    join(root, '../flutter_apk/test/fixtures/http_features.json'),
    JSON.stringify(fixtures, null, 2) + '\n',
  );
  await writeFile(
    join(root, '../docs/feature-audit-runtime.json'),
    JSON.stringify(
      {
        isolated: true,
        externalProviders: 'stubbed or disabled',
        httpRequests,
        checks: results.length,
        passed: results,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    'All ' + results.length + ' isolated HTTP feature checks passed.',
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await stop(api);
  await connection?.close().catch(() => {});
  await stop(mongo);
  await rm(temporary, { recursive: true, force: true });
}
