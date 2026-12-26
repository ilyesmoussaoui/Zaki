import type { $Enums, TenantTx } from '../../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../../platform/kernel/index.js';
import type { Partners } from '../../partners/index.js';
import { fromDbDate, type IsoDate } from '../domain/calendar.js';
import { D, min, owedOf, sum, text4, ZERO, type Money } from '../domain/money.js';
import type { DocumentRow } from '../repository/documents.js';
import { sourceOf } from './assess.js';

/** Money the client gave before the invoice: with its BL, or for an invoice since cancelled. */
export interface Prepayment {
  readonly entryId: string;
  /** Of the receipt or of the avoir. */
  readonly number: string;
  readonly date: IsoDate;
  /** What this invoice takes of it. */
  readonly amount: Money;
  /** Charged on the whole receipt, the day of the cash. Never charged again. */
  readonly stampDuty: Money;
  /** Null for an avoir. */
  readonly mode: $Enums.PaymentMode | null;
  readonly reference: string | null;
}

export const prepaidBy = (prepayments: readonly Prepayment[]): Money =>
  sum(prepayments.map((prepayment) => prepayment.amount));

/** How a fully prepaid invoice was paid. Null when that says nothing about a payment. */
export function modeOfPrepaid(prepayments: readonly Prepayment[]) {
  const payments = prepayments.filter((prepayment) => prepayment.mode !== null);
  const modes = new Set(payments.map((prepayment) => prepayment.mode));
  const [first] = payments;
  if (!first?.mode || payments.length < prepayments.length) return null;
  return {
    mode: modes.size === 1 ? first.mode : ('MIXED' as const),
    reference: payments.length === 1 ? first.reference : null,
  };
}

const deliveriesOf = (document: DocumentRow): string[] => [
  ...new Set(
    document.salesDocumentLines.flatMap((line) => {
      const source = sourceOf(line);
      return source?.document.type === 'BL' ? [source.documentId] : [];
    }),
  ),
];

/**
 * What this invoice can use, oldest first. A cash BL already bore its stamp duty on its own
 * receipt, so its invoice must neither ask for the money nor for the duty again
 * (fiscal-dz.md, section 6).
 */
export async function availablePrepayments(
  tx: TenantTx,
  d: DossierContext,
  ledger: Partners['ledger'],
  document: DocumentRow,
): Promise<Prepayment[]> {
  const deliveryIds = document.type === 'FACTURE' ? deliveriesOf(document) : [];
  if (deliveryIds.length === 0) return [];
  // An invoice cancelled to be made again leaves its payment on the avoir.
  const cancelling = await tx.salesDocument.findMany({
    where: {
      dossierId: d.dossierId,
      type: 'AVOIR',
      status: 'VALIDATED',
      avoirReason: 'CANCELLATION',
      partnerId: document.partnerId,
      corrects: { salesDocumentLinksAsTarget: { some: { sourceId: { in: deliveryIds } } } },
      salesDocumentLines: { none: { warehouseId: { not: null } } },
    },
    select: { id: true },
  });
  const open = await ledger.openItems(tx, d, {
    partnerId: document.partnerId,
    side: 'CUSTOMER',
    documentIds: [...deliveryIds, ...cancelling.map((avoir) => avoir.id)],
  });
  let left = owedOf(document);
  const taken = open.flatMap((item) => {
    const amount = min(D(item.remaining).negated(), left);
    if (amount.lte(ZERO)) return [];
    left = left.minus(amount);
    return [{ ...item, taken: amount }];
  });
  const payments = await paymentsOf(
    tx,
    d,
    taken.map((item) => item.paymentId),
  );
  return taken.map((item) => ({
    entryId: item.entryId,
    number: item.reference ?? '',
    date: item.date,
    amount: item.taken,
    ...paidWith(payments, item.paymentId),
  }));
}

/**
 * What a validated invoice took when it was validated. The matches written with it carry the
 * same instant. A check that bounces later does not change its paper.
 */
export async function usedPrepayments(
  tx: TenantTx,
  d: DossierContext,
  document: DocumentRow,
): Promise<Prepayment[]> {
  if (document.type !== 'FACTURE' || !document.validatedAt) return [];
  const rows = await tx.settlementAllocation.findMany({
    where: {
      dossierId: d.dossierId,
      createdAt: document.validatedAt,
      reversesId: null,
      debitEntry: { kind: 'FACTURE', salesDocumentId: document.id },
      // Money collected with the invoice itself names no BL.
      creditEntry: {
        OR: [
          { kind: 'PAYMENT', salesDocumentId: { not: null } },
          { kind: 'AVOIR', salesDocument: { correctsId: { not: document.id } } },
        ],
      },
    },
    include: { creditEntry: true },
    orderBy: { id: 'asc' },
  });
  const payments = await paymentsOf(
    tx,
    d,
    rows.map((row) => row.creditEntry.paymentId),
  );
  return rows.map(({ amount, creditEntry }) => ({
    entryId: creditEntry.id,
    number: creditEntry.reference ?? '',
    date: fromDbDate(creditEntry.entryDate),
    amount: D(amount),
    ...paidWith(payments, creditEntry.paymentId),
  }));
}

export const prepaymentsOf = (
  tx: TenantTx,
  d: DossierContext,
  ledger: Partners['ledger'],
  document: DocumentRow,
): Promise<Prepayment[]> =>
  document.status === 'DRAFT'
    ? availablePrepayments(tx, d, ledger, document)
    : usedPrepayments(tx, d, document);

/** Settles the new invoice with them. */
export async function usePrepayments(
  tx: TenantTx,
  v: ValidationScope,
  ledger: Partners['ledger'],
  debitEntryId: string,
  prepayments: readonly Prepayment[],
): Promise<void> {
  for (const { entryId, amount } of prepayments) {
    await ledger.allocate(tx, v, {
      creditEntryId: entryId,
      date: v.fiscalDate,
      to: [{ debitEntryId, amount: text4(amount) }],
    });
  }
}

type PaymentFacts = Pick<Prepayment, 'stampDuty' | 'mode' | 'reference'>;

async function paymentsOf(
  tx: TenantTx,
  d: DossierContext,
  ids: readonly (string | null)[],
): Promise<ReadonlyMap<string, PaymentFacts>> {
  const known = ids.filter((id) => id !== null);
  if (known.length === 0) return new Map();
  const rows = await tx.payment.findMany({
    where: { dossierId: d.dossierId, id: { in: known } },
    select: { id: true, stampDuty: true, mode: true, reference: true },
  });
  return new Map(
    rows.map(({ id, stampDuty, ...rest }) => [id, { stampDuty: D(stampDuty), ...rest }]),
  );
}

const paidWith = (
  payments: ReadonlyMap<string, PaymentFacts>,
  paymentId: string | null,
): PaymentFacts =>
  payments.get(paymentId ?? '') ?? { stampDuty: ZERO, mode: null, reference: null };
