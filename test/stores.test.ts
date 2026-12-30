import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  RequestMethod,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { firstValueFrom, of } from 'rxjs';
import { StoresModule } from '../src/modules/stores/stores.module.js';
import { ConsignmentsModule } from '../src/modules/consignments/consignments.module.js';
import { StoresController } from '../src/modules/stores/stores.controller.js';
import { StoresService } from '../src/modules/stores/stores.service.js';
import type { StoresRepository } from '../src/modules/stores/stores.repository.js';
import type { ProductMediaService } from '../src/integrations/firebase/product-media.service.js';
import { ApiResponseInterceptor } from '../src/common/interceptors/api-response.interceptor.js';

test('GET and POST stores are owned by a single module and canonical controller', () => {
  const endpoints = new Map<string, Function[]>();
  for (const module of [ConsignmentsModule, StoresModule]) {
    const controllers: Function[] =
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, module) ?? [];
    for (const controller of controllers) {
      if (Reflect.getMetadata(PATH_METADATA, controller) !== 'stores') continue;
      for (const method of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = controller.prototype[method];
        if (typeof handler !== 'function') continue;
        const verb = Reflect.getMetadata(METHOD_METADATA, handler);
        const path = Reflect.getMetadata(PATH_METADATA, handler);
        if (path !== '' && path !== '/') continue;
        const key = String(verb);
        endpoints.set(key, [...(endpoints.get(key) ?? []), controller]);
      }
    }
  }
  assert.deepEqual(endpoints.get(String(RequestMethod.GET)), [
    StoresController,
  ]);
  assert.deepEqual(endpoints.get(String(RequestMethod.POST)), [
    StoresController,
  ]);
});

test('owner without a workspace receives the empty items contract and one API envelope', async () => {
  const service = new StoresService(
    {
      async workspace(user: string) {
        assert.equal(user, 'USR-000001');
        return null;
      },
      async list() {
        assert.fail('no workspace must not query stores');
      },
    } as unknown as StoresRepository,
    {} as ProductMediaService,
  );
  const result = await service.list('USR-000001');
  assert.deepEqual(result, { items: [] });
  const envelope = await firstValueFrom(
    new ApiResponseInterceptor().intercept(
      {} as ExecutionContext,
      { handle: () => of(result) } as CallHandler,
    ),
  );
  assert.deepEqual(envelope, { data: { items: [] } });
});

test('empty existing workspace and search filters use the same items contract', async () => {
  const service = new StoresService(
    {
      async workspace() {
        return 'WS-000001';
      },
      async list(workspace: string, status: string, search: string) {
        assert.equal(workspace, 'WS-000001');
        assert.equal(status, 'active');
        assert.equal(search, 'Toko');
        return [];
      },
    } as unknown as StoresRepository,
    {} as ProductMediaService,
  );
  assert.deepEqual(await service.list('USR-000001', 'active', '  Toko  '), {
    items: [],
  });
});

test('store records retain all fields required by the list, detail and consignment forms', async () => {
  const row = {
    _id: 'TOK-WS000001-000001',
    name: 'Toko Berkah',
    status: 'active',
    picName: 'Andi',
    phone: '081234567890',
    addressText: 'Bandung',
    notes: 'Titip mingguan',
  };
  let created: Record<string, string> | undefined;
  const service = new StoresService(
    {
      async workspace() {
        return 'WS-000001';
      },
      async list() {
        return [row];
      },
      async create(workspace: string, data: Record<string, string>) {
        assert.equal(workspace, 'WS-000001');
        created = data;
        return { ...row, ...data };
      },
    } as unknown as StoresRepository,
    {} as ProductMediaService,
  );
  assert.deepEqual(await service.list('USR-000001'), { items: [row] });
  const saved = await service.create('USR-000001', {
    name: ' Toko Berkah ',
    picName: ' Andi ',
    phone: '081234567890',
    addressText: 'Bandung',
    notes: 'Titip mingguan',
  });
  assert(saved);
  assert.equal(saved._id, row._id);
  assert.equal(saved.name, 'Toko Berkah');
  assert.equal(saved.status, 'active');
  assert.equal(created?.picName, 'Andi');
  assert.equal(created?.notes, 'Titip mingguan');
});
