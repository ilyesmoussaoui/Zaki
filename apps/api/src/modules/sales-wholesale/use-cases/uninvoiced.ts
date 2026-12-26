import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import type { Partners } from '../../partners/index.js';
import { fromDbDate, toDbDate, type IsoDate } from '../domain/calendar.js';
import { amountsLeft, uninvoicedOf } from '../domain/flow.js';
import { D, sum, text4, ZERO, type Money } from '../domain/money.js';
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

export interface UninvoicedSale {
  readonly id: string;
  readonly number: string;
  readonly date: IsoDate;
  readonly partnerId: string;
  readonly partnerName: string;
  readonly goodsHt: string;
  readonly servicesHt: string;
  readonly tva: string;
}

/**
 * The BLs of a company that no invoice covered at the end of a day, at what is left of them.
 * Crates are left out: their deposit is a debt to the client, not income.
 */
export async function uninvoicedSalesBetween(
  tx: TenantTx,
  d: Pick<DossierContext, 'tenantId' | 'dossierId'>,
  { from, to }: { readonly from: IsoDate; readonly to: IsoDate },
): Promise<UninvoicedSale[]> {
  const day = toDbDate(to);
  const deliveries = await tx.salesDocument.findMany({
    where: {
      dossierId: d.dossierId,
      type: 'BL',
      status: 'VALIDATED',
      issueDate: { gte: toDbDate(from), lte: day },
      // One that is complete today may have been invoiced after that day.
      OR: [
        { fulfilmentStatus: { not: 'COMPLETE' } },
        { salesDocumentLinksAsSource: { some: { target: { issueDate: { gt: day } } } } },
      ],
    },
    select: {
      id: true,
      number: true,
      issueDate: true,
      partnerId: true,
      partner: { select: { legalName: true } },
      totalHt: true,
      totalTva: true,
      salesDocumentLines: {
        select: {
          id: true,
          tvaRate: true,
          lineHt: true,
          quantity: true,
          product: { select: { kind: true } },
        },
      },
    },
    orderBy: [{ issueDate: 'asc' }, { number: 'asc' }],
  });
  const used = await usedQuantities(
    tx,
    d,
    deliveries.flatMap((delivery) => delivery.salesDocumentLines.map((line) => line.id)),
    to,
  );
  return deliveries.flatMap((delivery) => {
    const left = amountsLeft(
      delivery.salesDocumentLines.map((line) => ({
        tvaRate: D(line.tvaRate),
        ht: D(line.lineHt),
        quantity: D(line.quantity),
        used: used.get(line.id) ?? ZERO,
        isService: line.product?.kind === 'SERVICE',
      })),
      { ht: D(delivery.totalHt), tva: D(delivery.totalTva) },
    );
    if (left.goodsHt.plus(left.servicesHt).lte(ZERO)) return [];
    return [
      {
        id: delivery.id,
        number: delivery.number ?? '',
        date: fromDbDate(delivery.issueDate),
        partnerId: delivery.partnerId,
        partnerName: delivery.partner.legalName,
        goodsHt: text4(left.goodsHt),
        servicesHt: text4(left.servicesHt),
        tva: text4(left.tva),
      },
    ];
  });
}
