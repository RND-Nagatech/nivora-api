import {
  Injectable,
  ServiceUnavailableException,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, type Model } from 'mongoose';
import {
  physicalField,
  toLogicalDocument,
  toPhysicalDocument,
} from '../../database/persistence/document-mapper.js';
import {
  physicalFilter,
  physicalProjection,
} from '../../database/persistence/query-mapper.js';
import { AUTH_USER, AUTH_SESSION } from './auth.schemas.js';
import { RESET_CHALLENGE, resetSchema } from './reset.schemas.js';

type Doc = Record<string, unknown>;
const entity = 'passwordResetChallenges' as const;
@Injectable()
export class ResetRepository {
  private checkedAt = 0;
  constructor(
    @InjectModel(RESET_CHALLENGE) private readonly resets: Model<Doc>,
    @InjectModel(AUTH_USER) private readonly users: Model<Doc>,
    @InjectModel(AUTH_SESSION) private readonly sessions: Model<Doc>,
    @InjectConnection() private readonly connection: Connection,
  ) {}
  async assertIndexes() {
    if (Date.now() - this.checkedAt < 30000) return;
    try {
      const actual = await this.resets.collection
        .listIndexes({ maxTimeMS: 5000 })
        .toArray();
      for (const [key, options] of resetSchema.indexes())
        if (
          !actual.some(
            (index) =>
              JSON.stringify(index.key) === JSON.stringify(key) &&
              (!options.unique || index.unique === true) &&
              (options.expireAfterSeconds === undefined ||
                options.expireAfterSeconds === index.expireAfterSeconds) &&
              JSON.stringify(options.partialFilterExpression) ===
                JSON.stringify(index.partialFilterExpression),
          )
        )
          throw Error();
      this.checkedAt = Date.now();
    } catch {
      throw new ServiceUnavailableException({
        code: 'AUTH_INDEXES_REQUIRED',
        message: 'Pemulihan akun belum siap.',
      });
    }
  }
  async issue(input: {
    emailHash: string;
    userId: string;
    otpHash: string;
    otpSalt: string;
    now: Date;
    otpExpiresInSeconds: number;
    resendAfterSeconds: number;
  }) {
    const { emailHash, userId, otpHash, otpSalt, now } = input;
    const cooldownUntil = new Date(
      now.getTime() + input.resendAfterSeconds * 1000,
    );
    const otpExpiresAt = new Date(
      now.getTime() + input.otpExpiresInSeconds * 1000,
    );
    try {
      await this.resets
        .findOneAndUpdate(
          physicalFilter(entity, { emailHash, cooldownUntil: { $lte: now } }),
          {
            $set: toPhysicalDocument(entity, {
              userId,
              otpHash,
              otpSalt,
              otpExpiresAt,
              attempts: 0,
              cooldownUntil,
              expiresAt: new Date(
                Math.max(cooldownUntil.getTime(), otpExpiresAt.getTime()),
              ),
            }),
            $unset: {
              [physicalField(entity, 'resetTokenHash')]: 1,
              [physicalField(entity, 'tokenExpiresAt')]: 1,
            },
          },
          { upsert: true, new: true, maxTimeMS: 5000 },
        )
        .exec();
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      )
        throw new HttpException('Tunggu sebelum meminta kode baru.', 429);
      throw error;
    }
  }
  async revokeUndelivered(emailHash: string, otpHash: string) {
    await this.resets
      .deleteOne(physicalFilter(entity, { emailHash, otpHash }), {
        maxTimeMS: 5000,
      })
      .exec();
  }
  async challenge(emailHash: string) {
    const doc = await this.resets
      .findOne(physicalFilter(entity, { emailHash }))
      .select(
        physicalProjection(entity, [
          'emailHash',
          'userId',
          'otpHash',
          'otpSalt',
          'otpExpiresAt',
          'attempts',
          'cooldownUntil',
          'resetTokenHash',
          'tokenExpiresAt',
          'expiresAt',
        ]),
      )
      .maxTimeMS(5000)
      .lean()
      .exec();
    return doc ? toLogicalDocument(entity, doc) : null;
  }
  async wrongOtp(emailHash: string, now: Date) {
    await this.resets
      .updateOne(
        physicalFilter(entity, {
          emailHash,
          otpExpiresAt: { $gt: now },
          attempts: { $lt: 5 },
        }),
        { $inc: { [physicalField(entity, 'attempts')]: 1 } },
        { maxTimeMS: 5000 },
      )
      .exec();
  }
  async verify(
    emailHash: string,
    otpHash: string,
    now: Date,
    resetTokenHash: string,
    cooldownUntil: Date,
  ) {
    const tokenExpiresAt = new Date(now.getTime() + 600000);
    const doc = await this.resets
      .findOneAndUpdate(
        physicalFilter(entity, {
          emailHash,
          otpHash,
          otpExpiresAt: { $gt: now },
          attempts: { $lt: 5 },
        }),
        {
          $set: toPhysicalDocument(entity, {
            resetTokenHash,
            tokenExpiresAt,
            expiresAt: new Date(
              Math.max(tokenExpiresAt.getTime(), cooldownUntil.getTime()),
            ),
          }),
          $unset: {
            [physicalField(entity, 'otpHash')]: 1,
            [physicalField(entity, 'otpSalt')]: 1,
            [physicalField(entity, 'otpExpiresAt')]: 1,
          },
        },
        { new: true, maxTimeMS: 5000 },
      )
      .exec();
    return !!doc;
  }
  async currentPasswordHash(resetTokenHash: string, now: Date) {
    const rawChallenge = await this.resets
      .findOne(
        physicalFilter(entity, {
          resetTokenHash,
          tokenExpiresAt: { $gt: now },
        }),
      )
      .select(physicalProjection(entity, ['userId']))
      .maxTimeMS(5000)
      .lean()
      .exec();
    if (!rawChallenge)
      throw new UnauthorizedException(
        'Token reset kedaluwarsa atau sudah digunakan.',
      );
    const challenge = toLogicalDocument(entity, rawChallenge);
    if (typeof challenge.userId !== 'string')
      throw new UnauthorizedException('Token reset tidak valid.');
    const rawUser = await this.users
      .findOne(
        physicalFilter('users', {
          _id: challenge.userId,
          status: 'active',
        }),
      )
      .select(physicalProjection('users', ['passwordHash']))
      .maxTimeMS(5000)
      .lean()
      .exec();
    const user = rawUser ? toLogicalDocument('users', rawUser) : null;
    if (typeof user?.passwordHash !== 'string')
      throw new UnauthorizedException('Akun tidak tersedia.');
    return user.passwordHash;
  }
  async complete(
    resetTokenHash: string,
    passwordHash: string,
    previousPasswordHash: string,
    now: Date,
  ) {
    await this.connection.transaction(async (session) => {
      const raw = await this.resets
        .findOneAndDelete(
          physicalFilter(entity, {
            resetTokenHash,
            tokenExpiresAt: { $gt: now },
          }),
          { session, maxTimeMS: 5000 },
        )
        .lean()
        .exec();
      if (!raw)
        throw new UnauthorizedException(
          'Token reset kedaluwarsa atau sudah digunakan.',
        );
      const challenge = toLogicalDocument(entity, raw);
      const userId = challenge.userId;
      const updated = await this.users
        .updateOne(
          physicalFilter('users', {
            _id: userId,
            status: 'active',
            passwordHash: previousPasswordHash,
          }),
          {
            $set: toPhysicalDocument('users', { passwordHash }),
            $inc: { [physicalField('users', 'authVersion')]: 1 },
          },
          { session, maxTimeMS: 5000 },
        )
        .exec();
      if (updated.matchedCount !== 1)
        throw new UnauthorizedException('Akun tidak tersedia.');
      await this.sessions
        .updateMany(
          physicalFilter('authSessions', {
            userId,
            revokedAt: { $exists: false },
          }),
          { $set: toPhysicalDocument('authSessions', { revokedAt: now }) },
          { session, maxTimeMS: 5000 },
        )
        .exec();
    });
  }
}
