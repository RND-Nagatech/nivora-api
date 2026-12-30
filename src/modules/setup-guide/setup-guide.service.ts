import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  contractFor,
  type EntityName,
} from '../../database/persistence/collection-contracts.js';
import { physicalField as field } from '../../database/persistence/document-mapper.js';

@Injectable()
export class SetupGuideService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private collection(entity: EntityName) {
    return this.connection.collection(contractFor(entity).collection);
  }

  async current(userId: string) {
    const [user, workspace] = await Promise.all([
      this.collection('users').findOne(
        { [field('users', '_id')]: userId },
        {
          projection: { [field('users', 'setupGuideSeenAt')]: 1 },
          maxTimeMS: 5000,
        },
      ),
      this.collection('workspaces').findOne(
        { [field('workspaces', 'ownerUserId')]: userId },
        { projection: { [field('workspaces', '_id')]: 1 }, maxTimeMS: 5000 },
      ),
    ]);
    if (!user) throw new NotFoundException('Akun tidak ditemukan.');
    const workspaceId = workspace?.[field('workspaces', '_id')];
    const exists = (
      entity: 'products' | 'stores' | 'consignments',
      extra: Record<string, unknown> = {},
    ) =>
      this.collection(entity).findOne(
        { [field(entity, 'workspaceId')]: workspaceId, ...extra },
        { projection: { _id: 1 }, maxTimeMS: 5000 },
      );
    const [product, store, consignment] = workspaceId
      ? await Promise.all([
          exists('products', { [field('products', 'status')]: 'active' }),
          exists('stores', { [field('stores', 'status')]: 'active' }),
          exists('consignments', {
            [field('consignments', 'status')]: 'confirmed',
          }),
        ])
      : [null, null, null];
    const steps = {
      workspace: !!workspace,
      product: !!product,
      store: !!store,
      consignment: !!consignment,
    };
    return {
      seen: !!user[field('users', 'setupGuideSeenAt')],
      steps,
      completedCount: Object.values(steps).filter(Boolean).length,
    };
  }

  async acknowledge(userId: string) {
    const seen = field('users', 'setupGuideSeenAt');
    const id = field('users', '_id');
    await this.collection('users').updateOne(
      { [id]: userId, [seen]: { $exists: false } },
      { $set: { [seen]: new Date() } },
    );
    return { seen: true };
  }
}
