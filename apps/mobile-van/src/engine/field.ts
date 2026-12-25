import {
  D,
  stockOperationPayload,
  sum,
  toAmount,
  ZERO,
  type Decimal,
  type StockOperationRecord,
} from '@zaki/fiscal-engine';
import type { TourClient } from '@zaki/contracts';
import type { ClientStateRow, GeoPoint, VisitOutcome, VisitRow } from './records.js';
import { uuidv7 } from './id.js';
import { Refusal } from './refusal.js';
import { clientOf, receive, splitPayment, visitPayload, type Payment } from './sell.js';
import { slipSnapshot } from './snapshots.js';
import { act, stampOf, type Engine } from './writer.js';

/** Oldest debt first, which is what the law presumes when the client names none. */
export function shareOut(
  client: Pick<TourClient, 'openItems'>,
  account: Pick<ClientStateRow, 'remaining'>,
  amount: Decimal,
) {
  let left = amount;
  return [...client.openItems]
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))
    .flatMap((item) => {
      const open = D(account.remaining[item.entryId] ?? item.remaining);
      if (left.lte(0) || open.lte(0)) return [];
      const part = open.lt(left) ? open : left;
      left = left.minus(part);
      return [
        {
          entryId: item.entryId,
          documentId: item.documentId,
          reference: item.reference,
          date: item.date,
          amount: part,
        },
      ];
    });
}

/** Recouvrement: money for what the client already owes. */
export const collect = (
  engine: Engine,
  input: { readonly visitId: string; readonly payment: Payment },
) =>
  act(engine, 'van.collection.v1', {}, async (w) => {
    const visit = await w.db.visits.get(input.visitId);
    if (!visit) throw new Error(`Unknown visit ${input.visitId}`);
    const { client, account } = await clientOf(w, visit.clientId);
    if (D(account.owed).lte(0)) throw new Refusal('AMOUNT_ABOVE_DEBT', { amount: '0.0000' });
    const split = splitPayment(w, input.payment, account.owed);
    const shares = shareOut(client, account, split.credited);
    const receipt = await receive(w, {
      client,
      account,
      payment: input.payment,
      split,
      allocations: shares,
      label: client.legalName,
      reference: null,
    });
    const after: VisitRow = {
      ...visit,
      arrivedAt: visit.arrivedAt ?? w.at,
      outcome: visit.outcome === 'SALE' ? 'SALE' : 'COLLECTION_ONLY',
      collected: toAmount(D(visit.collected).plus(split.credited)),
    };
    await w.db.visits.put(after);
    return {
      payload: {
        visit: visitPayload(after),
        receipt: {
          settles: shares.flatMap((s) =>
            s.documentId === null ? [] : [{ documentId: s.documentId, amount: toAmount(s.amount) }],
          ),
          transaction: receipt.record,
        },
      },
      result: {
        receiptId: receipt.paymentId,
        number: receipt.number,
        change: toAmount(split.change),
      },
    };
  });

export interface ReturnLine {
  readonly productId: string;
  readonly packagingId: string;
  readonly quantity: string;
  /** False for broken or expired goods: they come back but are not sold again. */
  readonly resalable: boolean;
}

/** Goods a client gives back. The office decides the credit note; no money moves here. */
export const takeBack = (
  engine: Engine,
  input: {
    readonly visitId: string;
    readonly lines: readonly ReturnLine[];
    readonly reason: string;
  },
) =>
  act(engine, 'van.return.v1', {}, async (w) => {
    const visit = await w.db.visits.get(input.visitId);
    if (!visit) throw new Error(`Unknown visit ${input.visitId}`);
    const reason = input.reason.trim();
    if (reason.length < 3) throw new Refusal('REASON_REQUIRED');
    const { client } = await clientOf(w, visit.clientId);
    const products = new Map((await w.db.need('products')).map((p) => [p.id, p]));
    const lines = input.lines.flatMap((l) => {
      const product = products.get(l.productId);
      const packaging = product?.packagings.find((p) => p.id === l.packagingId);
      if (!product || !packaging || D(l.quantity).lte(0)) return [];
      const base = D(l.quantity).times(packaging.factor);
      if (!product.allowsDecimals && !base.isInteger()) throw new Refusal('AMOUNT_INVALID');
      return [{ ...l, product, packaging, base }];
    });
    if (lines.length === 0) throw new Refusal('EMPTY');
    for (const l of lines) {
      // The lot is unknown on the road. The office can name it when it checks the goods.
      await w.stock(
        { productId: l.product.id, lotId: null, lotNumber: null, expiryDate: null },
        { [l.resalable ? 'returned' : 'damaged']: l.base },
      );
    }
    const { number } = w.number('STOCK_OPERATION');
    const record: StockOperationRecord = {
      ...w.scope,
      id: w.id(),
      type: 'SALE_RETURN',
      number,
      operationDate: w.date,
      salesDocumentId: null,
      purchaseDocumentId: null,
      transferId: null,
      inventoryCountId: null,
      reversesId: null,
      reason,
      movements: lines.map((l, index) => ({
        lineNo: index + 1,
        warehouseId: w.tour.warehouse.id,
        productId: l.product.id,
        lotId: null,
        quantity: l.base,
        packagingId: l.packaging.id,
        packagingQuantity: l.quantity,
        cost: null,
        costOfId: null,
        replacesCostId: null,
        salesLineId: null,
        purchaseLineId: null,
      })),
    };
    const proof = w.record('stock_operation', record.id, number, stockOperationPayload(record));
    w.journal({
      id: record.id,
      kind: 'RETURN',
      documentType: 'STOCK_OPERATION',
      number,
      clientId: client.id,
      businessDate: w.cashDate,
      amount: '0.0000',
      method: null,
      sales: null,
      proof: { sequenceNo: proof.sequenceNo, recordHash: proof.recordHash },
      print: slipSnapshot(w, {
        slipType: 'TRANSFER',
        number,
        from: client.legalName,
        to: w.tour.vehicle.plate,
        openingCash: null,
        lines: lines.map((l) => ({
          sku: l.product.sku,
          nameFr: l.product.nameFr,
          nameAr: l.product.nameAr,
          packagingLabel: l.packaging.labelFr,
          packagingLabelAr: l.packaging.labelAr,
          packagingQuantity: l.quantity,
          baseQuantity: l.base,
          baseUnit: l.product.packagings.find((p) => p.isBase)?.labelFr ?? '',
          baseUnitAr: l.product.packagings.find((p) => p.isBase)?.labelAr ?? null,
          lotNumber: null,
          expiryDate: null,
        })),
        notes: reason,
        proof,
      }),
    });
    const after: VisitRow = { ...visit, arrivedAt: visit.arrivedAt ?? w.at };
    await w.db.visits.put(after);
    return {
      payload: {
        visit: visitPayload(after),
        clientId: client.id,
        stock: record,
        /** Line numbers of the goods that must not be sold again. */
        damagedLines: lines.flatMap((l, index) => (l.resalable ? [] : [index + 1])),
      },
      result: { id: record.id, number },
    };
  });

/** Fuel, tolls, a tyre: money out of the drawer, with its reason. */
export const spend = (
  engine: Engine,
  input: { readonly categoryId: string; readonly amount: string; readonly label: string },
) =>
  act(engine, 'van.expense.v1', {}, async (w) => {
    if (!/^\d{1,12}(\.\d{1,2}0{0,2})?$/.test(input.amount) || D(input.amount).lte(0)) {
      throw new Refusal('AMOUNT_INVALID');
    }
    const category = (await w.db.need('expenseCategories')).find((c) => c.id === input.categoryId);
    if (!category) throw new Refusal('REASON_REQUIRED');
    const label = input.label.trim() || category.nameFr;
    const { number } = w.number('PAYMENT_OUT');
    const { record, proof } = await w.money({
      kind: 'EXPENSE',
      direction: 'OUT',
      method: 'CASH',
      amount: input.amount,
      reference: null,
      label,
      payment: {
        id: w.id(),
        number,
        date: w.date,
        partnerId: null,
        expenseId: w.id(),
        groupId: null,
        refundOfId: null,
        amount: input.amount,
        stampBase: ZERO,
        stampTranches: 0,
        stampRate: ZERO,
        stampDutyBeforeCap: ZERO,
        stampDuty: ZERO,
        stampCredit: ZERO,
        cashLimitReason: null,
      },
      allocations: [],
      instrument: null,
      stampDuty: ZERO,
      ruleset: stampOf(w.ruleset),
    });
    w.journal({
      id: record.id,
      kind: 'EXPENSE',
      documentType: 'PAYMENT_OUT',
      number,
      clientId: null,
      businessDate: record.transactionDate,
      amount: toAmount(input.amount),
      method: 'CASH',
      sales: null,
      proof: { sequenceNo: proof.sequenceNo, recordHash: proof.recordHash },
      print: null,
    });
    return {
      payload: { transaction: record, categoryId: category.id },
      result: { id: record.id },
    };
  });

/** Opens a visit. It stays on the phone until something happens there or the driver leaves. */
export async function arrive(
  engine: Engine,
  input: { readonly visitId: string; readonly gps: GeoPoint | null },
): Promise<void> {
  const { db } = engine;
  await db.transaction('rw', db.visits, db.state, async () => {
    const [visit, state] = await Promise.all([
      db.visits.get(input.visitId),
      db.state.get('device'),
    ]);
    if (!visit || state?.phase !== 'OPEN') return;
    const at = new Date(Math.max(engine.now(), Date.parse(state.lastInstant))).toISOString();
    await db.visits.put({
      ...visit,
      arrivedAt: visit.arrivedAt ?? at,
      gps: input.gps ?? visit.gps,
      // Back at a client marked closed or skipped.
      leftAt: null,
      outcome: ['CLOSED_SHOP', 'SKIPPED', 'NO_SALE'].includes(visit.outcome)
        ? 'PENDING'
        : visit.outcome,
      reason: null,
    });
  });
}

/** A client who is not on today's route. */
export async function addStop(engine: Engine, clientId: string): Promise<string> {
  const { db } = engine;
  return db.transaction('rw', db.visits, db.state, async () => {
    const state = await db.state.get('device');
    if (state?.phase !== 'OPEN' || !state.tourId) throw new Refusal('NO_TOUR');
    const visits = await db.visits.where('tourId').equals(state.tourId).toArray();
    const known = visits.find((v) => v.clientId === clientId);
    if (known) return known.id;
    const id = uuidv7(engine.now(), engine.random);
    await db.visits.add({
      id,
      tourId: state.tourId,
      clientId,
      position: Math.max(0, ...visits.map((v) => v.position)) + 1,
      outcome: 'PENDING',
      arrivedAt: null,
      leftAt: null,
      gps: null,
      reason: null,
      soldTtc: '0.0000',
      collected: '0.0000',
    });
    return id;
  });
}

/** Ends a visit, with a reason when nothing was sold. */
export const leave = (
  engine: Engine,
  input: {
    readonly visitId: string;
    readonly outcome?: Extract<VisitOutcome, 'NO_SALE' | 'CLOSED_SHOP' | 'SKIPPED'>;
    readonly reason?: string;
  },
) =>
  act(engine, 'van.visit.v1', { always: true }, async (w) => {
    const visit = await w.db.visits.get(input.visitId);
    if (!visit) throw new Error(`Unknown visit ${input.visitId}`);
    const done = visit.outcome === 'SALE' || visit.outcome === 'COLLECTION_ONLY';
    const reason = input.reason?.trim() ?? '';
    if (!done && (!input.outcome || (input.outcome === 'NO_SALE' && reason === ''))) {
      throw new Refusal('REASON_REQUIRED');
    }
    const after: VisitRow = {
      ...visit,
      outcome: done ? visit.outcome : (input.outcome ?? 'NO_SALE'),
      reason: done ? null : reason || null,
      arrivedAt: visit.arrivedAt ?? (input.outcome === 'SKIPPED' ? null : w.at),
      leftAt: w.at,
    };
    await w.db.visits.put(after);
    return { payload: { visit: visitPayload(after) }, result: after };
  });

export const collectedTotal = (visits: readonly VisitRow[]): Decimal =>
  sum(visits.map((v) => v.collected));
