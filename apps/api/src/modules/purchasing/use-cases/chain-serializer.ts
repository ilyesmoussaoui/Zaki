import { purchaseDocumentPayload } from '@zaki/fiscal-engine';
import type { ChainSerializer } from '../../audit-isca/index.js';
import * as repo from '../repository.js';

/** Lets the verifier rebuild what was hashed from the rows as they are now. */
export const purchaseDocumentSerializer: ChainSerializer = {
  type: 'PURCHASE_DOCUMENT',
  async payloads(tx, ids) {
    const rows = await repo.findAnywhere(tx, ids);
    return new Map(rows.map((row) => [row.id, purchaseDocumentPayload(repo.recordOf(row))]));
  },
};
