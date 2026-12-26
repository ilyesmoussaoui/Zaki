import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import type { PrintPartyInput } from '@zaki/print';
import type { PrintSources } from '../../custom-fields/index.js';
import { age } from '../../partners/index.js';
import { fromDbDate, fromNullableDate } from '../domain/calendar.js';
import { D, owedOf, text4 } from '../domain/money.js';
import type { SalesDeps } from '../ports.js';
import { findClient } from '../repository/clients.js';
import { findDocuments, type DocumentRow } from '../repository/documents.js';
import { buyerOf, sellerOf, type Party } from './parties.js';
import { prepaidBy, prepaymentsOf } from './prepayments.js';
import { uninvoicedOn } from './uninvoiced.js';

const printed = (party: Party): PrintPartyInput => ({
  legalName: party.legalName,
  legalNameAr: party.legalNameAr,
  legalForm: party.legalForm,
  activity: party.activity,
  address: party.address,
  addressAr: party.addressAr,
  rc: party.rc,
  nif: party.nif,
  nis: party.nis,
  ai: party.ai,
  shareCapital: party.shareCapital?.toFixed(4) ?? null,
  phone: party.phone,
  bankAccount: party.bankAccount ?? null,
});

/** What `custom-fields` puts on paper for sales. */
export function salesPrintSources({
  partners,
  deposits,
}: Pick<SalesDeps, 'partners' | 'deposits'>): Pick<
  PrintSources,
  'salesDocument' | 'clientStatement'
> {
  /** Frozen at validation. A draft shows the files as they are now. */
  async function partiesOf(tx: TenantTx, d: DossierContext, row: DocumentRow) {
    const frozen = (role: 'SELLER' | 'BUYER') =>
      row.salesDocumentParties.find((party) => party.role === role);
    const [seller, buyer] = [frozen('SELLER'), frozen('BUYER')];
    if (seller && buyer) return { seller: printed(seller), buyer: printed(buyer) };
    const company = await tx.dossier.findFirstOrThrow({ where: { id: d.dossierId } });
    return { seller: printed(sellerOf(company)), buyer: printed(buyerOf(row.partner)) };
  }

  /** The full avoir, or the last of several that together cancelled the invoice. */
  async function cancellationOf(tx: TenantTx, d: DossierContext, row: DocumentRow) {
    if (row.cancellationStatus !== 'CANCELLED') return null;
    const avoir = await tx.salesDocument.findFirstOrThrow({
      where: { dossierId: d.dossierId, correctsId: row.id, type: 'AVOIR', status: 'VALIDATED' },
      orderBy: { validatedAt: 'desc' },
      select: { number: true, issueDate: true },
    });
    return referenceTo(avoir);
  }

  /** Whether a receipt was written with it: both then carry the same instant. */
  async function wasCollected(tx: TenantTx, d: DossierContext, row: DocumentRow) {
    if (!row.validatedAt) return false;
    const receipts = await tx.partnerLedgerEntry.count({
      where: {
        dossierId: d.dossierId,
        kind: 'PAYMENT',
        partnerId: row.partnerId,
        side: 'CUSTOMER',
        createdAt: row.validatedAt,
      },
    });
    return receipts > 0;
  }

  return {
    async salesDocument(tx, d, id) {
      const [row] = await findDocuments(tx, d.dossierId, [id]);
      if (!row || row.status === 'DISCARDED') return null;
      const sources = await tx.salesDocument.findMany({
        where: {
          dossierId: d.dossierId,
          id: { in: row.salesDocumentLinksAsTarget.map((link) => link.sourceId) },
          // The invoice of an avoir has a line of its own on the page.
          ...(row.correctsId && { NOT: { id: row.correctsId } }),
        },
        orderBy: [{ issueDate: 'asc' }, { number: 'asc' }],
        select: { type: true, number: true, issueDate: true },
      });
      const packaging = (await deposits.read(tx, [id])).get(id) ?? [];
      const prepayments = await prepaymentsOf(tx, d, partners.ledger, row);
      const paidBefore = prepayments.at(-1);
      const isPrepaid = paidBefore !== undefined && prepaidBy(prepayments).gte(owedOf(row));
      const isCollected = isPrepaid || (await wasCollected(tx, d, row));
      return {
        type: 'SALES_DOCUMENT',
        documentType: row.type,
        number: row.number,
        issueDate: fromDbDate(row.issueDate),
        dueDate: fromNullableDate(row.dueDate),
        validUntil: fromNullableDate(row.validUntil),
        deliveryDate: fromNullableDate(row.deliveryDate),
        period:
          row.periodStart && row.periodEnd
            ? { start: fromDbDate(row.periodStart), end: fromDbDate(row.periodEnd) }
            : null,
        ...(await partiesOf(tx, d, row)),
        buyerIsConsumer: row.partner.kind === 'INDIVIDUAL',
        lines: row.salesDocumentLines.map((line) => ({
          reference: line.product?.sku ?? null,
          description: line.description,
          descriptionAr: line.descriptionAr,
          packagingLabel: line.packagingLabel,
          packagingLabelAr: line.packaging?.nameAr ?? null,
          quantity: line.packagingQuantity.toFixed(4),
          unitPriceHt: line.unitPriceHt.toFixed(4),
          discountRate: line.discountRate.toFixed(4),
          isFreeGoods: line.isFreeGoods,
          globalDiscountShare: line.globalDiscountShare.toFixed(4),
          lineHt: line.lineHt.toFixed(4),
          tvaRate: line.tvaRate.toFixed(4),
          lots: line.salesLineLots.map(({ lot }) => ({
            code: lot.lotNumber,
            expiryDate: fromNullableDate(lot.expiryDate),
          })),
        })),
        taxes: row.salesDocumentTaxes.map((tax) => ({
          tvaRate: tax.tvaRate.toFixed(4),
          baseHt: tax.baseHt.toFixed(4),
          tvaAmount: tax.tvaAmount.toFixed(4),
          exemptionReason: tax.exemptionReason,
        })),
        globalDiscountAmount: row.globalDiscountAmount.toFixed(4),
        totalHt: row.totalHt.toFixed(4),
        totalTva: row.totalTva.toFixed(4),
        totalTtc: row.totalTtc.toFixed(4),
        stampDuty: row.stampDuty.toFixed(4),
        deposits: packaging.map((item) => ({
          label: item.nameFr,
          labelAr: item.nameAr,
          quantity: item.quantity,
          unitDeposit: item.unitDeposit,
          amount: item.amount,
        })),
        netPayable: row.netPayable.toFixed(4),
        amountInWordsFr: row.amountInWordsFr,
        amountInWordsAr: row.amountInWordsAr,
        payment: row.paymentMode && {
          mode: row.paymentMode,
          reference: row.paymentReference,
          date: isPrepaid
            ? paidBefore.date
            : fromNullableDate(isCollected ? row.issueDate : row.dueDate),
          isCollected,
        },
        prepayments: prepayments.map((item) => ({
          number: item.number,
          issueDate: item.date,
          amount: text4(item.amount),
          stampDuty: text4(item.stampDuty),
        })),
        sources: sources.map((source) => ({
          ...referenceTo(source),
          documentType: source.type,
        })),
        corrects: row.corrects && referenceTo(row.corrects),
        avoirReason: row.avoirReason,
        cancelledBy: await cancellationOf(tx, d, row),
        transport: {
          driverName: row.driverName,
          driverIdNumber: row.driverIdNumber,
          vehiclePlate: row.vehiclePlate,
          authorizationNo: row.blAuthorizationNo,
          authorizationDate: fromNullableDate(row.blAuthorizationDate),
        },
        deliveryAddress: row.deliveryAddress,
        customerOrderRef: row.customerOrderRef,
        notes: row.notes,
        customFields: row.customFields,
        proof:
          row.sequenceNo !== null && row.recordHash
            ? { sequenceNo: row.sequenceNo.toString(), recordHash: row.recordHash }
            : null,
      };
    },

    async clientStatement(tx, d, { clientId, from, to }) {
      const client = await findClient(tx, d.dossierId, clientId);
      if (!client) return null;
      const account = { partnerId: clientId, side: 'CUSTOMER' } as const;
      const { opening, entries } = await partners.ledger.statement(tx, d, { ...account, from, to });
      const closing = entries.reduce((total, entry) => total.plus(D(entry.amount)), D(opening));
      const aging = age(await partners.ledger.openItems(tx, d, { ...account, asOf: to }), to);
      const isCurrent = to >= d.fiscalDate;
      const uninvoiced = await uninvoicedOn(tx, d, partners.ledger, clientId, to);
      const { checksInPortfolio } = await partners.ledger.balance(tx, d, account);
      return {
        type: 'CUSTOMER_STATEMENT',
        customer: { ...printed(buyerOf(client)), email: client.email },
        from,
        to,
        openingBalance: opening,
        entries: entries.map(({ date, dueDate, kind, reference, label, amount }) => ({
          date,
          dueDate,
          kind,
          reference,
          label,
          amount,
        })),
        closingBalance: text4(closing),
        uninvoicedDeliveries: text4(uninvoiced),
        aging: {
          notDue: text4(aging.notDue),
          days0To30: text4(aging.d0to30),
          days31To60: text4(aging.d31to60),
          days61To90: text4(aging.d61to90),
          over90: text4(aging.over90),
        },
        creditLimit:
          client.account.creditPolicy === 'UNLIMITED'
            ? null
            : client.account.creditLimit.toFixed(4),
        // Kept as of today only, so an older statement leaves it out.
        pendingInstruments: isCurrent ? checksInPortfolio : null,
      };
    },
  };
}

function referenceTo(row: { readonly number: string | null; readonly issueDate: Date }) {
  if (!row.number) throw new Error('A document can only name a validated one');
  return { number: row.number, issueDate: fromDbDate(row.issueDate) };
}
