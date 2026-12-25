import type { SettlementListener } from '../../partners/index.js';
import { D } from '../../catalog-colisage/index.js';

/** Payments and avoirs that settle a supplier's document. Registered with the partner ledger. */
export const supplierSettlements: SettlementListener = {
  async settlementChanged(tx, _v, { documentId, settledTotal }) {
    const row = await tx.purchaseDocument.findFirst({ where: { id: documentId } });
    if (!row) return;
    const settled = D(settledTotal);
    const isPaid = settled.gte(D(row.netPayable));
    await tx.purchaseDocument.updateMany({
      where: { id: documentId },
      data: {
        settledAmount: settledTotal,
        settlementStatus: isPaid ? 'PAID' : settled.gt(0) ? 'PARTIAL' : 'UNPAID',
      },
    });
  },
};
