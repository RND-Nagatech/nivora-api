import { randomUUID } from 'node:crypto';
import {
  contractFor,
  embeddedFields,
  type EntityName,
} from './collection-contracts.js';
type Document = Record<string, unknown>;
function object(value: unknown): value is Document {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}
export function physicalField(entity: EntityName, logical: string): string {
  const contract = contractFor(entity);
  if (logical === '_id') return contract.code?.field ?? '_id';
  const [head, ...tail] = logical.split('.');
  const root =
    head && Object.hasOwn(contract.fields, head)
      ? contract.fields[head]
      : undefined;
  if (!root || logical.includes('$'))
    throw new Error(`Field logical tidak terdaftar: ${entity}.${logical}`);
  if (!tail.length) return root;
  const children = embeddedFields[`${entity}.${head}`];
  const mapped =
    tail.length === 1 && children && Object.hasOwn(children, tail[0]!)
      ? children[tail[0]!]
      : undefined;
  if (!mapped)
    throw new Error(
      `Nested field belum memiliki kontrak: ${entity}.${logical}`,
    );
  return `${root}.${mapped}`;
}
function mapEmbedded(
  entity: EntityName,
  key: string,
  value: unknown,
  reverse: boolean,
): unknown {
  const mapping = embeddedFields[`${entity}.${key}`];
  if (!mapping) {
    if (object(value))
      throw new Error(
        `Object memerlukan mapper fitur eksplisit: ${entity}.${key}`,
      );
    return value;
  }
  if (value === null || value === undefined) return value;
  if (!object(value))
    throw new Error(`Object nested tidak valid: ${entity}.${key}`);
  const result: Document = {};
  for (const [child, entry] of Object.entries(value)) {
    const target = reverse
      ? Object.entries(mapping).find(([, physical]) => physical === child)?.[0]
      : Object.hasOwn(mapping, child)
        ? mapping[child]
        : undefined;
    if (!target || object(entry) || Array.isArray(entry))
      throw new Error(`Field nested tidak valid: ${entity}.${key}.${child}`);
    result[target] = entry;
  }
  return result;
}
export function toPhysicalDocument(
  entity: EntityName,
  input: Document,
): Document {
  const result: Document = {};
  for (const [key, value] of Object.entries(input))
    result[physicalField(entity, key)] = mapEmbedded(entity, key, value, false);
  return result;
}
export function newPhysicalDocument(
  entity: EntityName,
  input: Document,
): Document {
  if (contractFor(entity).code && (typeof input._id !== 'string' || !input._id))
    throw new Error('Kode bisnis server wajib dialokasikan sebelum insert.');
  return {
    ...toPhysicalDocument(entity, input),
    _id: contractFor(entity).code ? randomUUID() : (input._id ?? randomUUID()),
  };
}
export function toLogicalDocument(
  entity: EntityName,
  input: Document,
): Document {
  const contract = contractFor(entity);
  const result: Document = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === '_id' && contract.code) continue;
    const logical =
      key === contract.code?.field
        ? '_id'
        : Object.entries(contract.fields).find(
            ([, physical]) => physical === key,
          )?.[0];
    if (!logical)
      throw new Error(`Field fisik tidak terdaftar: ${entity}.${key}`);
    result[logical] = mapEmbedded(entity, logical, value, true);
  }
  return result;
}
