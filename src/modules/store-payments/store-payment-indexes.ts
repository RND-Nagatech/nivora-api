import { physicalField as f } from '../../database/persistence/document-mapper.js';

export const storePaymentIndexes = [
  {
    name: 'store_payment_code_unique',
    keys: { [f('storePayments', '_id')]: 1 as const },
    unique: true,
  },
  {
    name: 'store_payment_operation_unique',
    keys: {
      [f('storePayments', 'workspaceId')]: 1 as const,
      [f('storePayments', 'operationKey')]: 1 as const,
    },
    unique: true,
    partialFilterExpression: {
      [f('storePayments', 'operationKey')]: { $type: 'string' },
    },
  },
  {
    name: 'store_payment_settlement_history',
    keys: {
      [f('storePayments', 'workspaceId')]: 1 as const,
      [f('storePayments', 'settlementId')]: 1 as const,
      [f('storePayments', 'paidAt')]: -1 as const,
    },
  },
  {
    name: 'store_payment_cash_period',
    keys: {
      [f('storePayments', 'workspaceId')]: 1 as const,
      [f('storePayments', 'paidAt')]: -1 as const,
    },
  },
] as const;
