import { Schema, type Connection, type Model } from 'mongoose';
import { contractFor, type EntityName } from './collection-contracts.js';
interface Counter {
  _id: string;
  urutan: number;
}
const counterSchema = new Schema<Counter>(
  {
    _id: { type: String, required: true },
    urutan: { type: Number, required: true },
  },
  {
    collection: 'ts_counter_kode',
    versionKey: false,
    autoCreate: false,
    autoIndex: false,
    strict: 'throw',
  },
);
export function codeNamespace(
  entity: EntityName,
  workspaceId?: string,
): { namespace: string; prefix: string } {
  const code = contractFor(entity).code;
  if (!code) throw new Error(`Entity tidak memakai kode bisnis: ${entity}`);
  if (code.counterScope === 'global')
    return { namespace: `${entity}:global`, prefix: code.prefix };
  if (!workspaceId || !/^WS-[0-9]{6,}$/.test(workspaceId))
    throw new Error('Kode workspace server wajib valid.');
  return {
    namespace: `${entity}:${workspaceId}`,
    prefix: `${code.prefix}-${workspaceId.replaceAll('-', '')}`,
  };
}
export function formatCode(prefix: string, sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1)
    throw new Error('Urutan kode di luar batas.');
  return `${prefix}-${String(sequence).padStart(6, '0')}`;
}
export class BusinessCodes {
  private readonly counters: Model<Counter>;
  constructor(connection: Connection) {
    this.counters =
      (connection.models.BusinessCodeCounter as Model<Counter> | undefined) ??
      connection.model<Counter>('BusinessCodeCounter', counterSchema);
  }
  async next(entity: EntityName, workspaceId?: string): Promise<string> {
    const { namespace, prefix } = codeNamespace(entity, workspaceId);
    // Independent allocation permits gaps on rollback; global counters never reset.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const counter = await this.counters
          .findOneAndUpdate(
            {
              _id: namespace,
              $or: [
                { urutan: { $lt: Number.MAX_SAFE_INTEGER } },
                { urutan: { $exists: false } },
              ],
            },
            { $inc: { urutan: 1 } },
            { upsert: true, new: true, maxTimeMS: 5000 },
          )
          .lean()
          .exec();
        if (!counter || typeof counter.urutan !== 'number')
          throw new Error('Counter tidak tersedia.');
        return formatCode(prefix, counter.urutan);
      } catch (error) {
        if (
          !(
            error &&
            typeof error === 'object' &&
            'code' in error &&
            error.code === 11000
          ) ||
          attempt === 2
        )
          throw error;
      }
    }
    throw new Error('Alokasi kode gagal.');
  }
}
