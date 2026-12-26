import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import type { Partners } from '../../partners/index.js';
import { toDbDate, type IsoDate } from '../domain/calendar.js';
import { uninvoicedOf } from '../domain/flow.js';
import { D, sum, ZERO, type Money } from '../domain/money.js';
import { usedQuantities, type DocumentRow } from '../repository/documents.js';

type Delivery = Pick<DocumentRow, 'totalTtc' | 'packagingDepositTotal'> & {
  readonly salesDocumentLines: readonly Pick<
    DocumentRow['salesDocumentLines'][number],
    'id' | 'tvaRate' | 'lineHt' | 'quantity'
  >[];
};

/** What a BL still puts at risk once `used` of each of its lines is invoiced. */
export const leftToInvoice = (delivery: Delivery, used: (lineId: string) => Money): Money =>
  uninvoicedOf(
    delivery.salesDocumentLines.map((line) => ({
      tvaRate: D(line.tvaRate),
      ht: D(line.lineHt),
      quantity: D(line.quantity),
      used: used(line.id),
    })),
    { ttc: D(delivery.totalTtc), deposit: D(delivery.packagingDepositTotal) },
  );

/**
 * What a client had received but not been invoiced at the end of a day.
 *
 * The figure of today is kept with the account. An earlier one is worked out again, so that a
 * statement printed twice for the same period says the same thing.
 */
export async function uninvoicedOn(
  tx: TenantTx,
  d: DossierContext,
  ledger: Partners['ledger'],
  clientId: string,
  day: IsoDate,
): Promise<Money> {
  if (day >= d.fiscalDate) {
    const account = await ledger.balance(tx, d, { partnerId: clientId, side: 'CUSTOMER' });
    return D(account.uninvoicedDeliveries);
  }
  const deliveries = await tx.salesDocument.findMany({
    where: {
      dossierId: d.dossierId,
      partnerId: clientId,
      type: 'BL',
      status: 'VALIDATED',
      issueDate: { lte: toDbDate(day) },
    },
    select: {
      totalTtc: true,
      packagingDepositTotal: true,
      salesDocumentLines: { select: { id: true, tvaRate: true, lineHt: true, quantity: true } },
    },
  });
  const lineIds = deliveries.flatMap((delivery) =>
    delivery.salesDocumentLines.map((line) => line.id),
  );
  const used = await usedQuantities(tx, d, lineIds, day);
  return sum(deliveries.map((delivery) => leftToInvoice(delivery, (id) => used.get(id) ?? ZERO)));
}
