import { stockOperationPayload } from '@zaki/fiscal-engine';
import type { ChainSerializer } from '../../audit-isca/index.js';
import * as repo from '../repository.js';

/** Lets the verifier rebuild what was hashed from the rows as they are now. */
export const stockOperationSerializer: ChainSerializer = {
  type: 'STOCK_OPERATION',
  async payloads(tx, ids) {
    const rows = await repo.findOperations(tx, ids);
    return new Map(rows.map((row) => [row.id, stockOperationPayload(repo.recordOf(row))]));
  },
};
