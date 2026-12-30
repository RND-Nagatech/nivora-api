import { physicalField } from './document-mapper.js';
import { contractFor, type EntityName } from './collection-contracts.js';

const operators = new Set([
  '$eq',
  '$ne',
  '$gt',
  '$gte',
  '$lt',
  '$lte',
  '$in',
  '$nin',
  '$exists',
]);
function scalar(value: unknown): boolean {
  return (
    value === null ||
    ['string', 'boolean'].includes(typeof value) ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    (value instanceof Date && !Number.isNaN(value.getTime()))
  );
}
export function physicalFilter(
  entity: EntityName,
  input: Readonly<Record<string, unknown>>,
  depth = 0,
): Record<string, unknown> {
  if (depth > 8 || Object.keys(input).length > 50)
    throw new Error('Filter terlalu kompleks.');
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(value) || value.length < 1 || value.length > 32)
        throw new Error('Filter gabungan tidak valid.');
      output[key] = value.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item))
          throw new Error('Filter gabungan tidak valid.');
        return physicalFilter(
          entity,
          item as Record<string, unknown>,
          depth + 1,
        );
      });
      continue;
    }
    const physical = physicalField(entity, key);
    if (scalar(value)) {
      output[physical] = value;
      continue;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Nilai filter tidak didukung.');
    const condition: Record<string, unknown> = {};
    for (const [operator, operand] of Object.entries(value)) {
      if (!operators.has(operator))
        throw new Error(`Operator filter tidak didukung: ${operator}`);
      if (operator === '$in' || operator === '$nin') {
        if (
          !Array.isArray(operand) ||
          operand.length > 100 ||
          !operand.every(scalar)
        )
          throw new Error('Daftar filter tidak valid.');
      } else if (
        operator === '$exists' ? typeof operand !== 'boolean' : !scalar(operand)
      )
        throw new Error('Operand filter tidak valid.');
      condition[operator] = operand;
    }
    output[physical] = condition;
  }
  return output;
}
export function physicalProjection(
  entity: EntityName,
  fields: readonly string[],
): Record<string, 0 | 1> {
  if (!fields.length) throw new Error('Projection harus eksplisit.');
  const projection: Record<string, 0 | 1> = { _id: 0 };
  for (const field of fields) projection[physicalField(entity, field)] = 1;
  if (contractFor(entity).code) projection._id = 0;
  return projection;
}
