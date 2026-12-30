import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { createHash } from 'node:crypto';
import { contractFor } from '../../database/persistence/collection-contracts.js';
import {
  physicalField as f,
  toPhysicalDocument,
} from '../../database/persistence/document-mapper.js';

@Injectable()
export class PushDevicesRepository {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private get devices() {
    return this.connection.collection<{ _id: string; [key: string]: unknown }>(
      contractFor('pushDevices').collection,
    );
  }
  private get sessions() {
    return this.connection.collection(contractFor('authSessions').collection);
  }
  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  async register(
    userId: string,
    sessionId: string,
    token: string,
    platform: string,
  ) {
    const now = new Date();
    const session = await this.sessions.findOne(
      {
        [f('authSessions', '_id')]: sessionId,
        [f('authSessions', 'userId')]: userId,
        [f('authSessions', 'revokedAt')]: { $exists: false },
        [f('authSessions', 'expiresAt')]: { $gt: now },
      },
      { maxTimeMS: 5000 },
    );
    if (!session) return;
    const id = this.hash(token);
    const expiresAt = session[f('authSessions', 'expiresAt')] as Date;
    await this.devices.updateOne(
      { _id: id },
      {
        $set: toPhysicalDocument('pushDevices', {
          userId,
          sessionId,
          token,
          platform,
          expiresAt,
          updatedAt: now,
        }),
        $setOnInsert: toPhysicalDocument('pushDevices', { createdAt: now }),
      },
      { upsert: true, maxTimeMS: 5000 },
    );
    await this.devices.deleteMany({
      _id: { $ne: id },
      [f('pushDevices', 'sessionId')]: sessionId,
      [f('pushDevices', 'userId')]: userId,
    });
  }

  async unregister(userId: string, sessionId: string) {
    await this.devices.deleteMany({
      [f('pushDevices', 'userId')]: userId,
      [f('pushDevices', 'sessionId')]: sessionId,
    });
  }

  async activeForUser(
    userId: string,
  ): Promise<{ id: string; token: string }[]> {
    const now = new Date();
    const sessions = await this.sessions
      .find({
        [f('authSessions', 'userId')]: userId,
        [f('authSessions', 'revokedAt')]: { $exists: false },
        [f('authSessions', 'expiresAt')]: { $gt: now },
      })
      .project({ [f('authSessions', '_id')]: 1 })
      .limit(100)
      .maxTimeMS(5000)
      .toArray();
    const ids = sessions.map((row) => String(row[f('authSessions', '_id')]));
    if (!ids.length) return [];
    const rows = await this.devices
      .find({
        [f('pushDevices', 'userId')]: userId,
        [f('pushDevices', 'sessionId')]: { $in: ids },
        [f('pushDevices', 'expiresAt')]: { $gt: now },
      })
      .limit(100)
      .maxTimeMS(5000)
      .toArray();
    return rows.map((row) => ({
      id: String(row._id),
      token: String(row[f('pushDevices', 'token')]),
    }));
  }

  async removeInvalid(ids: string[]) {
    if (ids.length) await this.devices.deleteMany({ _id: { $in: ids } });
  }
}
