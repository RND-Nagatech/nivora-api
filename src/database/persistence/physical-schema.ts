import { randomUUID } from 'node:crypto';
import { Schema, type SchemaDefinition } from 'mongoose';
import {
  contractFor,
  embeddedFields,
  type EntityName,
} from './collection-contracts.js';
import { physicalField } from './document-mapper.js';
// Flat schema foundation only. Embedded schemas require an explicit feature adapter.
export function physicalSchema(
  entity: EntityName,
  logical: SchemaDefinition,
): Schema {
  const contract = contractFor(entity);
  const fields: SchemaDefinition = {
    _id: { type: String, default: randomUUID },
  };
  for (const [key, definition] of Object.entries(logical)) {
    if (key === '_id' || key === 'createdAt' || key === 'updatedAt')
      throw new Error('ID/timestamp dikelola schema factory.');
    const opaqueObject =
      (entity === 'activityLogs' && ['before', 'after'].includes(key)) ||
      (entity === 'outbox' && key === 'payload');
    const option =
      definition &&
      typeof definition === 'object' &&
      !Array.isArray(definition) &&
      !(definition instanceof Schema)
        ? (definition as Record<string, unknown>)
        : null;
    const declaredType = option ? option.type : definition;
    const scalarTypes: unknown[] = [String, Number, Boolean, Date, Buffer];
    const flat =
      scalarTypes.includes(declaredType) ||
      (Array.isArray(declaredType) &&
        declaredType.length === 1 &&
        scalarTypes.includes(declaredType[0]));
    if (embeddedFields[`${entity}.${key}`] || opaqueObject || !flat)
      throw new Error(
        `Schema nested/khusus memerlukan adapter fitur: ${entity}.${key}`,
      );
    fields[physicalField(entity, key)] = definition;
  }
  if (contract.code)
    fields[contract.code.field] = {
      type: String,
      required: true,
      immutable: true,
    };
  if (contract.scope === 'workspace')
    fields.kode_workspace = { type: String, required: true, immutable: true };
  const schema = new Schema(fields, {
    collection: contract.collection,
    strict: 'throw',
    versionKey: false,
    autoCreate: false,
    autoIndex: false,
    timestamps: {
      createdAt: contract.fields.createdAt!,
      updatedAt: contract.fields.updatedAt!,
    },
  });
  if (contract.code)
    schema.index({ [contract.code.field]: 1 }, { unique: true });
  return schema;
}
