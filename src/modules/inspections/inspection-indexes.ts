import type { EntityName } from '../../database/persistence/collection-contracts.js';
import { physicalField as f } from '../../database/persistence/document-mapper.js';
type Spec = {
  entity: EntityName;
  name: string;
  keys: Record<string, 1 | -1>;
  unique?: boolean;
  partialFilterExpression?: Record<string, unknown>;
};
export const inspectionIndexes: Spec[] = [
  {
    entity: 'inspections',
    name: 'inspection_code_unique',
    keys: { [f('inspections', '_id')]: 1 },
    unique: true,
  },
  {
    entity: 'inspections',
    name: 'inspection_operation_unique',
    keys: {
      [f('inspections', 'workspaceId')]: 1,
      [f('inspections', 'operationKey')]: 1,
    },
    unique: true,
    partialFilterExpression: {
      [f('inspections', 'operationKey')]: { $type: 'string' },
    },
  },
  {
    entity: 'inspections',
    name: 'inspection_store_history',
    keys: {
      [f('inspections', 'workspaceId')]: 1,
      [f('inspections', 'storeId')]: 1,
      [f('inspections', 'inspectionDate')]: -1,
    },
  },
  {
    entity: 'inspectionItems',
    name: 'inspection_item_code_unique',
    keys: { [f('inspectionItems', '_id')]: 1 },
    unique: true,
  },
  {
    entity: 'inspectionItems',
    name: 'inspection_item_batch_unique',
    keys: {
      [f('inspectionItems', 'workspaceId')]: 1,
      [f('inspectionItems', 'inspectionId')]: 1,
      [f('inspectionItems', 'consignmentItemId')]: 1,
    },
    unique: true,
  },
  {
    entity: 'inspectionItems',
    name: 'inspection_pending_returns',
    keys: {
      [f('inspectionItems', 'workspaceId')]: 1,
      [f('inspectionItems', 'returnReceivedAt')]: 1,
      [f('inspectionItems', 'createdAt')]: -1,
    },
  },
  {
    entity: 'settlements',
    name: 'settlement_code_unique',
    keys: { [f('settlements', '_id')]: 1 },
    unique: true,
  },
  {
    entity: 'settlements',
    name: 'settlement_inspection_unique',
    keys: {
      [f('settlements', 'workspaceId')]: 1,
      [f('settlements', 'inspectionId')]: 1,
    },
    unique: true,
  },
  {
    entity: 'stockMovements',
    name: 'stock_operation_entry_unique',
    keys: {
      [f('stockMovements', 'workspaceId')]: 1,
      [f('stockMovements', 'operationKey')]: 1,
      [f('stockMovements', 'entryKey')]: 1,
    },
    unique: true,
  },
  {
    entity: 'consignmentItems',
    name: 'inspection_active_batch_lookup',
    keys: {
      [f('consignmentItems', 'workspaceId')]: 1,
      [f('consignmentItems', 'status')]: 1,
      [f('consignmentItems', 'expiryDate')]: 1,
    },
  },
];
