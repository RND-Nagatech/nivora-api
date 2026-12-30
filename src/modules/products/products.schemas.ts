import { physicalSchema } from '../../database/persistence/physical-schema.js';
import { physicalField as f } from '../../database/persistence/document-mapper.js';

export const WORKSPACE = 'CatalogWorkspace';
export const PRODUCT = 'CatalogProduct';
export const STOCK_MOVEMENT = 'CatalogStockMovement';

export const workspaceSchema = physicalSchema('workspaces', {
  ownerUserId: { type: String, required: true, immutable: true },
  businessName: { type: String, required: true, maxlength: 120 },
  businessType: { type: String, maxlength: 80 },
  address: { type: String, maxlength: 500 },
  timezone: { type: String, required: true },
  currency: { type: String, required: true },
  logoImage: { type: String, maxlength: 250 },
  version: { type: Number, required: true },
});
workspaceSchema.index(
  { [f('workspaces', 'ownerUserId')]: 1 },
  { unique: true, name: 'workspace_owner_unique' },
);
// Explicit adapter for the contracted embedded receipt profile.
workspaceSchema.add({
  [f('workspaces', 'receiptProfile')]: {
    [f('workspaces', 'receiptProfile.displayName').split('.')[1]!]: {
      type: String,
      maxlength: 120,
    },
    [f('workspaces', 'receiptProfile.phone').split('.')[1]!]: {
      type: String,
      maxlength: 32,
    },
    [f('workspaces', 'receiptProfile.address').split('.')[1]!]: {
      type: String,
      maxlength: 500,
    },
    [f('workspaces', 'receiptProfile.footerText').split('.')[1]!]: {
      type: String,
      maxlength: 200,
    },
  },
});

export const productSchema = physicalSchema('products', {
  name: { type: String, required: true, maxlength: 120 },
  sku: { type: String, maxlength: 64 },
  imageUrl: { type: String, maxlength: 250 },
  unit: { type: String, required: true, maxlength: 24 },
  productionDate: { type: Date },
  expiryDate: { type: Date },
  defaultShelfLifeDays: { type: Number, required: true, min: 1 },
  baseReferencePrice: { type: Number, min: 0 },
  ownerAvailableQty: { type: Number, required: true, min: 0 },
  status: { type: String, required: true, enum: ['active', 'archived'] },
  version: { type: Number, required: true, min: 1 },
});
productSchema.index(
  { [f('products', 'workspaceId')]: 1, [f('products', 'sku')]: 1 },
  {
    name: 'product_workspace_sku_unique',
    unique: true,
    partialFilterExpression: { [f('products', 'sku')]: { $type: 'string' } },
  },
);
productSchema.index(
  {
    [f('products', 'workspaceId')]: 1,
    [f('products', 'status')]: 1,
    [f('products', 'name')]: 1,
  },
  { name: 'product_list' },
);

export const stockMovementSchema = physicalSchema('stockMovements', {
  productId: { type: String, required: true, immutable: true },
  locationType: { type: String, required: true, immutable: true },
  movementType: { type: String, required: true, immutable: true },
  qtyIn: { type: Number, required: true, min: 0, immutable: true },
  qtyOut: { type: Number, required: true, min: 0, immutable: true },
  referenceType: { type: String, required: true, immutable: true },
  referenceId: { type: String, required: true, immutable: true },
  occurredAt: { type: Date, required: true, immutable: true },
  actorUserId: { type: String, required: true, immutable: true },
  operationKey: { type: String, required: true, immutable: true },
  entryKey: { type: String, required: true, immutable: true },
});
stockMovementSchema.index(
  {
    [f('stockMovements', 'workspaceId')]: 1,
    [f('stockMovements', 'operationKey')]: 1,
    [f('stockMovements', 'entryKey')]: 1,
  },
  { name: 'stock_operation_entry_unique', unique: true },
);
stockMovementSchema.index(
  {
    [f('stockMovements', 'workspaceId')]: 1,
    [f('stockMovements', 'productId')]: 1,
    [f('stockMovements', 'locationType')]: 1,
    [f('stockMovements', 'storeId')]: 1,
    [f('stockMovements', 'occurredAt')]: 1,
  },
  { name: 'stock_product_history' },
);
