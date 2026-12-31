import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, type Model } from 'mongoose';
import { ProductMediaService } from '../../integrations/firebase/product-media.service.js';
import { ConflictException } from '@nestjs/common';
import { subscriptionAccess } from '../subscriptions/subscription-policy.js';
import { collectionContracts } from '../../database/persistence/collection-contracts.js';
import { physicalField as f } from '../../database/persistence/document-mapper.js';
import { BusinessCodes } from '../../database/persistence/business-codes.js';
import {
  newPhysicalDocument,
  toLogicalDocument,
  toPhysicalDocument,
} from '../../database/persistence/document-mapper.js';
import {
  physicalFilter,
  physicalProjection,
} from '../../database/persistence/query-mapper.js';
import {
  AUTH_SESSION,
  AUTH_USER,
  userSchema,
  sessionSchema,
} from './auth.schemas.js';
import type { AuthSession, AuthUser } from './auth.rules.js';
import {
  sessionSlotDecision,
  type ActiveSessionSlot,
} from './session-slots.js';

type Doc = Record<string, unknown>;
@Injectable()
export class AuthRepository {
  private readonly codes: BusinessCodes;
  private checkedAt = 0;
  private readonly logger = new Logger(AuthRepository.name);
  constructor(
    @InjectModel(AUTH_USER) private readonly users: Model<Doc>,
    @InjectModel(AUTH_SESSION) private readonly sessions: Model<Doc>,
    @InjectConnection() private readonly connection: Connection,
    private readonly media: ProductMediaService,
  ) {
    this.codes = new BusinessCodes(connection);
  }

  async changePassword(
    userId: string,
    oldHash: string,
    newHash: string,
  ): Promise<void> {
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const result = await this.users.updateOne(
          physicalFilter('users', {
            _id: userId,
            status: 'active',
            passwordHash: oldHash,
          }),
          {
            $set: toPhysicalDocument('users', { passwordHash: newHash }),
            $inc: { [f('users', 'authVersion')]: 1 },
          },
          { session, runValidators: true },
        );
        if (result.modifiedCount !== 1)
          throw new ConflictException(
            'Password akun sudah berubah. Silakan masuk kembali.',
          );
        await this.connection
          .collection(collectionContracts.pushDevices.collection)
          .deleteMany({ [f('pushDevices', 'userId')]: userId }, { session });
        await this.sessions.deleteMany(
          physicalFilter('authSessions', { userId }),
          { session },
        );
        await this.connection
          .collection(collectionContracts.passwordResetChallenges.collection)
          .deleteMany(
            { [f('passwordResetChallenges', 'userId')]: userId },
            { session },
          );
      });
    } finally {
      await session.endSession();
    }
  }

  async deleteAccount(userId: string): Promise<void> {
    const session = await this.connection.startSession();
    const photos: {
      workspaceId: string;
      filename: string;
      kind: 'products' | 'stores' | 'workspaces';
    }[] = [];
    try {
      await session.withTransaction(async () => {
        const user = await this.users.findOneAndUpdate(
          physicalFilter('users', { _id: userId, status: 'active' }),
          { $set: toPhysicalDocument('users', { status: 'disabled' }) },
          { session, new: false },
        );
        if (!user) throw new ConflictException('Akun sudah tidak aktif.');
        const workspace = await this.connection
          .collection(collectionContracts.workspaces.collection)
          .findOne({ [f('workspaces', 'ownerUserId')]: userId }, { session });
        if (workspace) {
          const workspaceId = workspace[f('workspaces', '_id')];
          for (const kind of ['products', 'stores'] as const) {
            const collection = this.connection.collection(
              collectionContracts[kind].collection,
            );
            const rows = await collection
              .find(
                { [f(kind, 'workspaceId')]: workspaceId },
                { projection: { [f(kind, 'imageUrl')]: 1, _id: 0 }, session },
              )
              .toArray();
            for (const row of rows) {
              const filename = row[f(kind, 'imageUrl')];
              if (
                typeof filename === 'string' &&
                /^[0-9a-f-]{36}\.(png|jpg)$/.test(filename)
              )
                photos.push({
                  workspaceId: String(workspaceId),
                  filename,
                  kind,
                });
            }
          }
          const logo = workspace[f('workspaces', 'logoImage')];
          if (
            typeof logo === 'string' &&
            /^[0-9a-f-]{36}\.(png|jpg)$/.test(logo)
          )
            photos.push({
              workspaceId: String(workspaceId),
              filename: logo,
              kind: 'workspaces',
            });
          for (const contract of Object.values(collectionContracts)) {
            if (contract.scope !== 'workspace') continue;
            if (contract.erasurePolicy !== 'delete-on-owner-account-deletion')
              throw new Error(
                'Kebijakan penghapusan collection belum ditetapkan.',
              );
            await this.connection
              .collection(contract.collection)
              .deleteMany(
                { [contract.fields.workspaceId!]: workspaceId },
                { session },
              );
          }
          await this.connection
            .collection(collectionContracts.providerEvents.collection)
            .deleteMany(
              { [f('providerEvents', 'workspaceId')]: workspaceId },
              { session },
            );
          await this.connection
            .collection(collectionContracts.workspaces.collection)
            .deleteOne(
              {
                [f('workspaces', '_id')]: workspaceId,
                [f('workspaces', 'ownerUserId')]: userId,
              },
              { session },
            );
        }
        await this.connection
          .collection(collectionContracts.pushDevices.collection)
          .deleteMany({ [f('pushDevices', 'userId')]: userId }, { session });
        await this.sessions.deleteMany(
          physicalFilter('authSessions', { userId }),
          { session },
        );
        await this.connection
          .collection(collectionContracts.passwordResetChallenges.collection)
          .deleteMany(
            { [f('passwordResetChallenges', 'userId')]: userId },
            { session },
          );
        await this.users.deleteOne(
          physicalFilter('users', { _id: userId, status: 'disabled' }),
          { session },
        );
      });
    } finally {
      await session.endSession();
    }
    for (const photo of photos) {
      await this.media
        .remove(photo.workspaceId, photo.filename, photo.kind)
        .catch(() => {
          this.logger.warn(
            'Foto tidak dapat dibersihkan setelah penghapusan akun.',
          );
        });
    }
  }

  async assertIndexes(): Promise<void> {
    if (Date.now() - this.checkedAt < 30_000) return;
    try {
      for (const [model, schema] of [
        [this.users, userSchema],
        [this.sessions, sessionSchema],
      ] as const) {
        const actual = await model.collection
          .listIndexes({ maxTimeMS: 5000 })
          .toArray();
        for (const [key, options] of schema.indexes()) {
          if (
            !actual.some(
              (index) =>
                JSON.stringify(index.key) === JSON.stringify(key) &&
                (!options.unique || index.unique === true) &&
                (options.expireAfterSeconds === undefined ||
                  index.expireAfterSeconds === options.expireAfterSeconds) &&
                JSON.stringify(index.partialFilterExpression) ===
                  JSON.stringify(options.partialFilterExpression),
            )
          ) {
            throw new Error('Missing authentication index');
          }
        }
      }
      this.checkedAt = Date.now();
    } catch (_) {
      this.logger.warn(
        'Auth indexes belum siap. Jalankan npm run db:auth-indexes secara manual pada database NIVORA.',
      );
      throw new ServiceUnavailableException({
        code: 'AUTH_INDEXES_REQUIRED',
        message: 'Autentikasi belum siap.',
      });
    }
  }

  async findUser(
    filter: Doc,
    includePassword = false,
  ): Promise<AuthUser | null> {
    const fields = [
      '_id',
      'name',
      'email',
      'phone',
      'status',
      ...(includePassword ? ['passwordHash'] : []),
    ];
    const doc = await this.users
      .findOne(physicalFilter('users', filter))
      .select(physicalProjection('users', fields))
      .maxTimeMS(5000)
      .lean()
      .exec();
    return doc
      ? (toLogicalDocument('users', doc) as unknown as AuthUser)
      : null;
  }
  async createUser(input: {
    name: string;
    email: string;
    phone?: string;
    passwordHash: string;
    termsVersion: string;
    termsAcceptedAt: Date;
  }): Promise<AuthUser> {
    const user = {
      _id: await this.codes.next('users'),
      ...input,
      status: 'active',
      authVersion: 0,
    };
    // Inserts use the connection's bounded selection/socket timeouts.
    await new this.users(newPhysicalDocument('users', user)).save();
    return user;
  }
  async createSession(input: Doc): Promise<{ kickedOther: boolean }> {
    const session = await this.connection.startSession();
    let kickedOther = false;
    try {
      await session.withTransaction(async () => {
        // Serialize session issuance for this account.
        await this.users.updateOne(
          { [f('users', '_id')]: String(input.userId) },
          { $inc: { [f('users', 'authVersion')]: 1 } },
          { session },
        );
        const workspace = await this.connection
          .collection(collectionContracts.workspaces.collection)
          .findOne(
            { [f('workspaces', 'ownerUserId')]: input.userId },
            { session },
          );
        if (workspace) {
          const subscription = await this.connection
            .collection(collectionContracts.subscriptions.collection)
            .findOne(
              {
                [f('subscriptions', 'workspaceId')]:
                  workspace[f('workspaces', '_id')],
              },
              { session },
            );
          if (
            subscription &&
            subscriptionAccess(toLogicalDocument('subscriptions', subscription))
              .allowed
          ) {
            const plan = await this.connection
              .collection(collectionContracts.subscriptionPlans.collection)
              .findOne(
                {
                  [f('subscriptionPlans', '_id')]:
                    subscription[f('subscriptions', 'planCode')],
                },
                { session },
              );
            const limits = plan
              ? (toLogicalDocument('subscriptionPlans', plan).limits as
                  | Doc
                  | undefined)
              : undefined;
            const max = limits?.devices;
            if (typeof max === 'number' && max > 0) {
              const now = new Date();
              const rows = await this.sessions.collection
                .find(
                  {
                    [f('authSessions', 'userId')]: input.userId,
                    [f('authSessions', 'revokedAt')]: { $exists: false },
                    [f('authSessions', 'expiresAt')]: { $gt: now },
                  },
                  {
                    session,
                    projection: {
                      [f('authSessions', 'deviceId')]: 1,
                      [f('authSessions', 'createdAt')]: 1,
                      [f('authSessions', 'expiresAt')]: 1,
                    },
                  },
                )
                .toArray();
              const decision = sessionSlotDecision(
                rows.map(
                  (row) =>
                    toLogicalDocument(
                      'authSessions',
                      row,
                    ) as unknown as ActiveSessionSlot,
                ),
                max,
                typeof input.deviceId === 'string' ? input.deviceId : undefined,
              );
              if (!decision.allowed)
                throw new ConflictException({
                  code: 'SESSION_LIMIT_REACHED',
                  message:
                    'Batas perangkat paket tercapai. Keluar dari perangkat lain terlebih dahulu.',
                });
              const revokeIds = [
                ...decision.replaceIds,
                ...(decision.kickId ? [decision.kickId] : []),
              ];
              if (revokeIds.length > 0) {
                await this.sessions.updateMany(
                  {
                    [f('authSessions', 'userId')]: input.userId,
                    [f('authSessions', '_id')]: { $in: revokeIds },
                  },
                  {
                    $set: toPhysicalDocument('authSessions', {
                      revokedAt: now,
                    }),
                  },
                  { session },
                );
                kickedOther = decision.kickId !== undefined;
              }
            }
          }
        }
        await new this.sessions(
          newPhysicalDocument('authSessions', input),
        ).save({ session });
      });
    } finally {
      await session.endSession();
    }
    return { kickedOther };
  }
  async findSession(
    accessHash: string,
    now: Date,
  ): Promise<AuthSession | null> {
    const doc = await this.sessions
      .findOne(
        physicalFilter('authSessions', {
          accessHash,
          revokedAt: { $exists: false },
          accessExpiresAt: { $gt: now },
          expiresAt: { $gt: now },
        }),
      )
      .select(
        physicalProjection('authSessions', [
          '_id',
          'userId',
          'accessExpiresAt',
          'expiresAt',
        ]),
      )
      .maxTimeMS(5000)
      .lean()
      .exec();
    return doc
      ? (toLogicalDocument('authSessions', doc) as unknown as AuthSession)
      : null;
  }
  async rotateSession(
    refreshHash: string,
    now: Date,
    values: Doc,
  ): Promise<AuthSession | null> {
    // Conditional replacement makes each refresh token single use.
    const doc = await this.sessions
      .findOneAndUpdate(
        physicalFilter('authSessions', {
          refreshHash,
          revokedAt: { $exists: false },
          expiresAt: { $gt: now },
        }),
        { $set: toPhysicalDocument('authSessions', values) },
        { new: false, runValidators: true, maxTimeMS: 5000 },
      )
      .select(
        physicalProjection('authSessions', [
          '_id',
          'userId',
          'accessExpiresAt',
          'expiresAt',
        ]),
      )
      .lean()
      .exec();
    return doc
      ? (toLogicalDocument('authSessions', doc) as unknown as AuthSession)
      : null;
  }
  async revoke(sessionId: string, now: Date): Promise<void> {
    await this.sessions
      .updateOne(
        physicalFilter('authSessions', {
          _id: sessionId,
          revokedAt: { $exists: false },
        }),
        { $set: toPhysicalDocument('authSessions', { revokedAt: now }) },
        { maxTimeMS: 5000 },
      )
      .exec();
  }
  async revokeRefresh(refreshHash: string, now: Date): Promise<void> {
    const session = await this.sessions
      .findOneAndUpdate(
        physicalFilter('authSessions', {
          refreshHash,
          revokedAt: { $exists: false },
        }),
        { $set: toPhysicalDocument('authSessions', { revokedAt: now }) },
        { new: false, maxTimeMS: 5000 },
      )
      .lean()
      .exec();
    if (session) {
      await this.connection
        .collection(collectionContracts.pushDevices.collection)
        .deleteMany(
          {
            [f('pushDevices', 'sessionId')]: String(session._id),
            [f('pushDevices', 'userId')]: String(
              session[f('authSessions', 'userId')],
            ),
          },
          { maxTimeMS: 5000 },
        )
        .catch(() => {
          this.logger.warn(
            'Registrasi push sesi akan kedaluwarsa melalui TTL.',
          );
        });
    }
  }
}
