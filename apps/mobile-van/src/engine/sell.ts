import type { TourClient } from '@zaki/contracts';
import {
  amountInWordsAr,
  amountInWordsFr,
  D,
  salesDocumentPayload,
  splitCash,
  stampDutyFor,
  stockOperationPayload,
  sum,
  toAmount,
  ZERO,
  type Amount,
  type Decimal,
  type SalesDocumentRecord,
  type StampDuty,
  type StockOperationRecord,
} from '@zaki/fiscal-engine';
import { allocate, quote, sellable, type Allocation, type QuoteLine } from './quote.js';
import { partyOf, type CartLine, type ClientStateRow, type VisitRow } from './records.js';
import { Refusal } from './refusal.js';
import { receiptSnapshot, salesSnapshot } from './snapshots.js';
import { act, stampOf, type Engine, type Writer } from './writer.js';

export interface CheckDetails {
  readonly number: string;
  readonly bankName: string;
  readonly dueDate: string;
}
/** What the client hands over. */
export type Payment =
  /** Notes put on the table, stamp duty included. */
  | { readonly method: 'CASH'; readonly handedOver: string }
  | { readonly method: 'CHECK'; readonly amount: string; readonly check: CheckDetails };

export interface PaymentSplit {
  /** Taken off the debt. */
  readonly credited: Decimal;
  readonly stamp: StampDuty;
  readonly change: Decimal;
}

const isMoney = (value: string): boolean =>
  /^\d{1,12}(\.\d{1,4})?$/.test(value) && D(value).toDecimalPlaces(2).eq(value);

/**
 * How a payment divides between debt, duty and change. A client who pays `due` in full owes
 * exactly its duty on top. One who pays less gets the largest credit that leaves room for it.
 */
export function splitPayment(
  w: Pick<Writer, 'ruleset'>,
  payment: Payment,
  due: Amount,
): PaymentSplit {
  const value = payment.method === 'CASH' ? payment.handedOver : payment.amount;
  if (!isMoney(value) || D(value).lte(0)) throw new Refusal('AMOUNT_INVALID');
  if (payment.method === 'CHECK') {
    if (D(value).gt(due)) throw new Refusal('AMOUNT_ABOVE_DEBT', { amount: toAmount(due) });
    return { credited: D(value), stamp: stampDutyFor(w.ruleset, 'CHECK', value), change: ZERO };
  }
  const whole = stampDutyFor(w.ruleset, 'CASH', due);
  const total = whole.duty.plus(due);
  if (D(value).gte(total)) return { credited: D(due), stamp: whole, change: D(value).minus(total) };
  return splitCash(w.ruleset, value);
}

export async function clientOf(
  w: Writer,
  clientId: string,
): Promise<{
  readonly client: TourClient;
  readonly account: ClientStateRow;
}> {
  const client = (await w.db.need('clients')).find((c) => c.id === clientId);
  const account = await w.db.clientStates.get(clientId);
  if (!client || !account) throw new Error(`Unknown client ${clientId}`);
  return { client, account };
}

/** Writes one receipt: the money, its number, the client's balance and the page to print. */
export async function receive(
  w: Writer,
  input: {
    readonly client: TourClient;
    readonly account: ClientStateRow;
    readonly payment: Payment;
    readonly split: PaymentSplit;
    readonly allocations: readonly {
      readonly entryId: string;
      readonly reference: string;
      readonly date: string;
      readonly amount: Decimal;
    }[];
    readonly label: string;
    readonly reference: string | null;
  },
) {
  const { client, account, payment, split } = input;
  const { number, seriesId } = w.number('PAYMENT_RECEIPT');
  const paymentId = w.id();
  const check = payment.method === 'CHECK' ? payment.check : null;
  if (check && (!check.number.trim() || !check.bankName.trim() || !check.dueDate)) {
    throw new Refusal('AMOUNT_INVALID');
  }
  const { record, proof } = await w.money({
    kind: 'CUSTOMER_RECEIPT',
    direction: 'IN',
    method: payment.method,
    amount: split.credited.plus(split.stamp.duty),
    reference: input.reference ?? check?.number ?? null,
    label: input.label,
    payment: {
      id: paymentId,
      number,
      date: w.date,
      partnerId: client.id,
      expenseId: null,
      groupId: null,
      refundOfId: null,
      amount: split.credited,
      stampBase: split.stamp.base,
      stampTranches: Number(split.stamp.tranches.toFixed(0)),
      stampRate: split.stamp.rate,
      stampDutyBeforeCap: split.stamp.beforeCap,
      stampDuty: split.stamp.duty,
      stampCredit: '0',
      cashLimitReason: null,
    },
    // The entries of the office ledger are not ours to name. The envelope says which documents
    // the client wanted to settle, and the ticket prints them.
    allocations: [],
    instrument: check && { id: w.id(), kind: 'CHEQUE', ...check },
    stampDuty: split.stamp.duty,
    ruleset: stampOf(w.ruleset),
  });
  const remaining = { ...account.remaining };
  for (const a of input.allocations) {
    remaining[a.entryId] = toAmount(D(remaining[a.entryId] ?? '0').minus(a.amount));
  }
  const after: ClientStateRow = {
    ...account,
    remaining,
    owed: toAmount(D(account.owed).minus(split.credited)),
    pendingInstruments: toAmount(D(account.pendingInstruments).plus(check ? split.credited : ZERO)),
  };
  await w.db.clientStates.put(after);
  w.journal({
    id: paymentId,
    kind: 'RECEIPT',
    documentType: 'PAYMENT_RECEIPT',
    number,
    clientId: client.id,
    businessDate: record.transactionDate,
    amount: toAmount(record.amount),
    method: payment.method,
    sales: null,
    proof: { sequenceNo: proof.sequenceNo, recordHash: proof.recordHash },
    print: receiptSnapshot(w, {
      number,
      client,
      mode: payment.method,
      check,
      amount: split.credited,
      stamp: split.stamp,
      allocations: input.allocations.map((a) => ({
        number: a.reference,
        issueDate: a.date,
        amount: a.amount,
      })),
      unallocated: split.credited.minus(sum(input.allocations.map((a) => a.amount))),
      balanceAfter: after.owed,
      proof,
    }),
  });
  return { paymentId, seriesId, number, record, after };
}

export const visitPayload = (v: VisitRow) => ({
  id: v.id,
  clientId: v.clientId,
  position: v.position,
  outcome: v.outcome,
  arrivedAt: v.arrivedAt,
  leftAt: v.leftAt,
  gps: v.gps,
  reason: v.reason,
});

export interface SaleInput {
  /** Made when the cart is opened. Selling twice with the same id sells once. */
  readonly id: string;
  readonly visitId: string;
  readonly lines: readonly CartLine[];
  readonly payment: Payment | null;
}

export interface SaleResult {
  readonly documentId: string;
  readonly number: string;
  readonly receiptId: string | null;
  readonly change: string;
}

/** Prints an invoice where the company chose to, otherwise a BL that is invoiced later. */
export function documentTypeFor(
  w: Pick<Writer, 'company' | 'features' | 'date'>,
  client: TourClient,
): 'BL' | 'FACTURE' {
  if (w.company.vanIssueMode === 'DIRECT_FACTURE' && w.features.flags.enable_van_direct_invoicing) {
    if (client.kind === 'COMPANY' && !(client.rc && client.nif && client.nis && client.address)) {
      throw new Refusal('CLIENT_IDENTITY_INCOMPLETE');
    }
    return 'FACTURE';
  }
  if (!w.company.blAuthorization) throw new Refusal('BL_NOT_AUTHORIZED');
  if (!client.isRegular) throw new Refusal('CLIENT_NOT_REGULAR');
  return 'BL';
}

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

async function alreadySold(engine: Engine, id: string): Promise<SaleResult | null> {
  const row = await engine.db.journal.get(id);
  if (!row) return null;
  const receipt = await engine.db.journal
    .where('nodeSeq')
    .equals(row.nodeSeq)
    .and((r) => r.kind === 'RECEIPT')
    .first();
  return {
    documentId: id,
    number: row.number ?? '',
    receiptId: receipt?.id ?? null,
    change: '0.0000',
  };
}

/** A sale: document, goods out of the van, money in the drawer. All of it, or none. */
export async function sell(engine: Engine, input: SaleInput): Promise<SaleResult> {
  const before = await alreadySold(engine, input.id);
  if (before) return before;
  return act(engine, 'van.sale.v1', {}, async (w) => {
    const visit = await w.db.visits.get(input.visitId);
    if (!visit) throw new Error(`Unknown visit ${input.visitId}`);
    const { client, account } = await clientOf(w, visit.clientId);
    if (client.isBlocked) throw new Refusal('CLIENT_BLOCKED');
    const type = documentTypeFor(w, client);

    const blockExpiredOn = w.features.flags.block_expired_batches ? w.date : null;
    const [products, tariffs, stock] = await Promise.all([
      w.db.need('products'),
      w.db.need('tariffs'),
      w.db.stock.where('tourId').equals(w.tour.id).toArray(),
    ]);
    const q = quote({
      lines: input.lines,
      products: new Map(products.map((p) => [p.id, p])),
      tariff: tariffs.find((t) => t.id === client.tariffId),
      ruleset: w.ruleset,
      stock,
      blockExpiredOn,
    });
    const [problem] = q.problems;
    if (problem) throw new Refusal(problem.code, { productId: problem.productId });
    if (!q.amounts || q.lines.length === 0) throw new Refusal('EMPTY');

    const split = input.payment && splitPayment(w, input.payment, q.ttc);
    // A check only counts once it is cashed, so it does not lower what the client is trusted with.
    const cashIn = split && input.payment?.method === 'CASH' ? split.credited : ZERO;
    if (client.creditLimit !== null && client.blocksOnCreditLimit && cashIn.lt(q.ttc)) {
      const exposure = D(account.owed).plus(account.pendingInstruments).plus(q.ttc).minus(cashIn);
      if (exposure.gt(client.creditLimit)) {
        throw new Refusal('CREDIT_LIMIT', {
          amount: toAmount(exposure.minus(client.creditLimit)),
        });
      }
    }

    const { taxes, ht, tva, ttc } = q.amounts;
    const issue = await issueGoods(w, q.lines, blockExpiredOn);
    const numbered = w.number(type);
    const { number } = numbered;
    const lineIds = q.lines.map(() => w.id());
    const mention = (code: string) =>
      w.ruleset.tvaRates.find((r) => r.code === code && r.isExempt)?.legalMentionFr ?? null;
    const document: SalesDocumentRecord = {
      ...w.scope,
      id: input.id,
      type,
      ...numbered,
      invoiceKind: type === 'FACTURE' ? 'STANDARD' : null,
      avoirKind: null,
      avoirReason: null,
      corrects: null,
      issueDate: w.date,
      dueDate: split && split.credited.gte(ttc) ? w.date : addDays(w.date, client.paymentTermDays),
      validUntil: null,
      deliveryDate: w.date,
      periodStart: null,
      periodEnd: null,
      channel: 'VAN',
      establishmentId: null,
      partnerId: client.id,
      warehouseId: w.tour.warehouse.id,
      salesRepId: w.tour.driver.id,
      tourId: w.tour.id,
      priceTierId: client.priceTierId,
      paymentMode: input.payment?.method ?? 'ON_CREDIT',
      paymentReference: input.payment?.method === 'CHECK' ? input.payment.check.number : null,
      blAuthorizationNo: type === 'BL' ? (w.company.blAuthorization?.number ?? null) : null,
      blAuthorizationDate: type === 'BL' ? (w.company.blAuthorization?.date ?? null) : null,
      deliveryAddress: null,
      vehiclePlate: w.tour.vehicle.plate,
      driverName: w.tour.driver.fullName,
      driverIdNumber: w.tour.driver.idNumber,
      customerOrderRef: null,
      notes: null,
      seller: partyOf(w.company),
      buyer: partyOf(client),
      lines: q.lines.map((l, index) => ({
        id: lineIds[index] ?? '',
        lineNo: index + 1,
        productId: l.product.id,
        packagingId: l.packaging.id,
        warehouseId: w.tour.warehouse.id,
        description: l.product.nameFr,
        descriptionAr: l.product.nameAr,
        packagingLabel: l.packaging.labelFr,
        packagingQuantity: l.quantity,
        quantity: l.base,
        unitPriceHt: l.unitPriceHt,
        discountRate: l.discountRate,
        discountAmount: l.discountAmount,
        isFreeGoods: l.isFree,
        promotionId: l.promotionId,
        freeForLineId: l.earnedBy === null ? null : (lineIds[l.earnedBy] ?? null),
        globalDiscountShare: ZERO,
        lineHt: l.ht,
        tvaCode: l.product.tvaCode,
        tvaRate: l.tvaRate,
        lots: (issue[index] ?? []).flatMap((p) =>
          p.stock.lotId === null ? [] : [{ lotId: p.stock.lotId, quantity: p.quantity }],
        ),
        sources: [],
      })),
      taxes: taxes.map((t) => ({
        tvaCode: t.tvaCode,
        tvaRate: t.rate,
        baseHt: t.base,
        tvaAmount: t.tva,
        serviceHt: ZERO,
        serviceTva: ZERO,
        exemptionReason: mention(t.tvaCode),
      })),
      grossHt: q.amounts.gross,
      lineDiscountTotal: q.amounts.lineDiscount,
      globalDiscountRate: ZERO,
      globalDiscountAmount: ZERO,
      totalHt: ht,
      totalTva: tva,
      totalTtc: ttc,
      // The duty belongs to the receipt, which is a document of its own.
      stampDuty: ZERO,
      packagingDepositTotal: ZERO,
      netPayable: ttc,
      amountInWordsFr: amountInWordsFr(toAmount(ttc)),
      amountInWordsAr: amountInWordsAr(toAmount(ttc)),
      sources: [],
      ruleset: { id: w.ruleset.id, ...stampOf(w.ruleset) },
      validatedById: w.tour.driver.userId,
      validatedAt: w.at,
    };
    const proof = w.record('sales_document', document.id, number, salesDocumentPayload(document));

    const stockRecord: StockOperationRecord = {
      ...w.scope,
      id: w.id(),
      type: 'SALE_ISSUE',
      // The sale has its own number.
      number: null,
      operationDate: w.date,
      salesDocumentId: document.id,
      purchaseDocumentId: null,
      transferId: null,
      inventoryCountId: null,
      reversesId: null,
      reason: null,
      movements: q.lines
        .flatMap((line, i) => (issue[i] ?? []).map((part, _, parts) => ({ line, i, part, parts })))
        .map(({ line, i, part, parts }, index) => ({
          lineNo: index + 1,
          warehouseId: w.tour.warehouse.id,
          productId: line.product.id,
          lotId: part.stock.lotId,
          quantity: part.quantity.neg(),
          packagingId: line.packaging.id,
          packagingQuantity: parts.length === 1 ? line.quantity : null,
          cost: null,
          costOfId: null,
          replacesCostId: null,
          salesLineId: lineIds[i] ?? null,
          purchaseLineId: null,
        })),
    };
    w.record('stock_operation', stockRecord.id, null, stockOperationPayload(stockRecord));

    const owing: ClientStateRow = { ...account, owed: toAmount(D(account.owed).plus(ttc)) };
    await w.db.clientStates.put(owing);
    w.journal({
      id: document.id,
      kind: type,
      documentType: type,
      number,
      clientId: client.id,
      businessDate: w.cashDate,
      amount: toAmount(ttc),
      method: input.payment?.method ?? null,
      sales: {
        ht: toAmount(ht),
        tva: toAmount(tva),
        ttc: toAmount(ttc),
        byRate: taxes.map((t) => ({
          tvaCode: t.tvaCode,
          rate: toAmount(t.rate),
          base: toAmount(t.base),
          tva: toAmount(t.tva),
        })),
      },
      proof: { sequenceNo: proof.sequenceNo, recordHash: proof.recordHash },
      print: salesSnapshot(w, {
        type,
        number,
        dueDate: document.dueDate,
        client,
        lines: q.lines.map((l, i) => ({
          ...l,
          lots: (issue[i] ?? []).flatMap(({ stock: s }) =>
            s.lotNumber === null ? [] : [{ code: s.lotNumber, expiryDate: s.expiryDate }],
          ),
        })),
        taxes: taxes.map((t) => ({
          ...t,
          mention: mention(t.tvaCode),
        })),
        ht,
        tva,
        ttc,
        paid:
          split && input.payment && split.credited.gte(ttc)
            ? {
                mode: input.payment.method,
                reference: input.payment.method === 'CHECK' ? input.payment.check.number : null,
              }
            : null,
        proof,
      }),
    });

    const receipt =
      split && input.payment
        ? await receive(w, {
            client,
            account: owing,
            payment: input.payment,
            split,
            allocations: [],
            label: `${number} · ${client.legalName}`,
            reference: number,
          })
        : null;

    const sold: VisitRow = {
      ...visit,
      outcome: 'SALE',
      arrivedAt: visit.arrivedAt ?? w.at,
      soldTtc: toAmount(D(visit.soldTtc).plus(ttc)),
      collected: toAmount(D(visit.collected).plus(split?.credited ?? ZERO)),
    };
    await w.db.visits.put(sold);
    await w.db.drafts.where('visitId').equals(visit.id).delete();
    return {
      payload: {
        visit: visitPayload(sold),
        document,
        stock: stockRecord,
        // Costs, debts and invoices are the office's work. The receipt says which sale it settles.
        receipt: receipt && {
          settles: [{ documentId: document.id, amount: toAmount(split?.credited ?? ZERO) }],
          transaction: receipt.record,
        },
      },
      result: {
        documentId: document.id,
        number,
        receiptId: receipt?.paymentId ?? null,
        change: toAmount(split?.change ?? ZERO),
      },
    };
  });
}

/** Takes each line out of the van, lot by lot. */
async function issueGoods(
  w: Writer,
  lines: readonly QuoteLine[],
  blockExpiredOn: string | null,
): Promise<readonly Allocation[][]> {
  const issued: Allocation[][] = [];
  for (const line of lines) {
    // Read again on purpose: the line before may have emptied a lot.
    const rows = await w.db.stock.where('tourId').equals(w.tour.id).toArray();
    const parts = allocate(sellable(rows, line.product.id, blockExpiredOn), line.base, new Map());
    if (!parts) throw new Refusal('STOCK_SHORT', { productId: line.product.id });
    for (const part of parts) {
      await w.stock(part.stock, { [line.isFree ? 'free' : 'sold']: part.quantity });
    }
    issued.push(parts);
  }
  return issued;
}
