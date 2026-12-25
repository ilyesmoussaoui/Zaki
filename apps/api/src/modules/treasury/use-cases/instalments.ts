import { D } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import type { TreasuryDeps } from '../ports.js';
import { dec } from '../repository/convert.js';

/**
 * An invoice may be paid without going through its schedule. The oldest instalments that the
 * payment covers in full are then paid too, so nobody is asked for the same money twice.
 */
export async function closeInstalments(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  paid: {
    readonly partnerId: string;
    readonly paymentId: string;
    readonly documentIds: readonly string[];
    /** The instalment the user chose to pay comes before older ones. */
    readonly chosenId?: string | undefined;
  },
): Promise<void> {
  for (const purchaseDocumentId of new Set(paid.documentIds)) {
    const planned = await tx.paymentSchedule.findMany({
      where: { dossierId: v.dossierId, purchaseDocumentId, status: 'PLANNED' },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    });
    if (planned.length === 0) continue;
    const open = await deps.partners.ledger.openItems(tx, v, {
      partnerId: paid.partnerId,
      side: 'SUPPLIER',
      documentIds: [purchaseDocumentId],
    });
    const left = open.reduce((s, i) => (D(i.remaining).gt(0) ? s.plus(i.remaining) : s), D('0'));
    let covered = planned.reduce((s, p) => s.plus(dec(p.amount)), D('0')).minus(left);
    planned.sort((a, b) => Number(b.id === paid.chosenId) - Number(a.id === paid.chosenId));
    for (const instalment of planned) {
      covered = covered.minus(dec(instalment.amount));
      if (covered.lt(0)) break;
      await tx.paymentSchedule.updateMany({
        where: { id: instalment.id },
        data: { status: 'PAID', paymentId: paid.paymentId, version: { increment: 1 } },
      });
    }
  }
}
