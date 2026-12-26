import type { DENOMINATIONS, TourProduct } from '@zaki/contracts';
import {
  cashDayTotals,
  closeCash,
  D,
  dailyClosingPayload,
  isRoundingGap,
  runningTotal,
  stockOperationPayload,
  sum,
  toAmount,
  ZERO,
  type Amount,
  type DailyClosingRecord,
  type Decimal,
  type StockOperationRecord,
} from '@zaki/fiscal-engine';
import { stockKey } from './database.js';
import { plannedVisits } from './install.js';
import type { CashRow, JournalRow, StockRow } from './records.js';
import { Refusal } from './refusal.js';
import { visitPayload } from './sell.js';
import { slipSnapshot, zSnapshot } from './snapshots.js';
import { act, dayAfter, type Engine, type Writer } from './writer.js';

export type Counts = Partial<Record<(typeof DENOMINATIONS)[number], number>>;
export const countedCash = (counts: Counts): Decimal =>
  sum(Object.entries(counts).map(([value, count]) => D(value).times(count.toString())));

/** Quantity really found in the van for a load line. Lines left out were found as written. */
export interface LoadCheck {
  readonly productId: string;
  readonly lotId: string | null;
  /** Base units. */
  readonly quantity: string;
}

/**
 * The driver checks the load and signs for it. What is missing on departure is the depot's
 * difference, never the driver's.
 */
export const startTour = (
  engine: Engine,
  input: {
    readonly checks: readonly LoadCheck[];
    readonly openingCash: string;
    readonly odometer: number | null;
  },
) =>
  act(engine, 'van.tour_started.v1', { tour: 'NEW' }, async (w) => {
    if (w.state.tourId === w.tour.id) throw new Refusal('TOUR_CLOSED');
    const { tour } = w;
    const { cashbox } = tour;
    if (D(input.openingCash).isNeg()) throw new Refusal('AMOUNT_INVALID');
    const lastClosedOn =
      [w.state.cash.lastClosedOn, cashbox.lastClosedOn]
        .filter((d) => d !== null)
        .sort()
        .at(-1) ?? null;
    const own = w.state.cash;
    // This device closed the cashbox last when it knows a higher number than the office.
    const ahead = BigInt(own.zNumber) > BigInt(cashbox.lastZNumber);
    w.state = {
      ...w.state,
      tourId: tour.id,
      phase: 'OPEN',
      cash: {
        balance: toAmount(cashbox.openingBalance),
        opening: toAmount(cashbox.openingBalance),
        lastClosedOn,
        zNumber: ahead ? own.zNumber : cashbox.lastZNumber,
        cumulativeSalesTtc: ahead ? own.cumulativeSalesTtc : toAmount(cashbox.cumulativeSalesTtc),
        closedThrough: w.state.head.sequenceNo,
      },
    };
    await w.db.stock.clear();
    await w.db.visits.where('tourId').equals(tour.id).delete();
    await w.db.drafts.clear();

    const checked = new Map(input.checks.map((c) => [stockKey(c.productId, c.lotId), c.quantity]));
    const products = new Map((await w.db.need('products')).map((p) => [p.id, p]));
    const planned = new Map<string, (typeof tour.load)[number] & { total: Decimal }>();
    for (const line of tour.load) {
      const key = stockKey(line.productId, line.lotId);
      const total = (planned.get(key)?.total ?? ZERO).plus(line.quantity);
      planned.set(key, { ...line, total });
    }
    const confirmed: { productId: string; lotId: string | null; sent: string; found: string }[] =
      [];
    for (const [key, line] of planned) {
      const found = D(checked.get(key) ?? line.total);
      if (found.isNeg() || found.gt(line.total)) throw new Refusal('AMOUNT_INVALID');
      confirmed.push({
        productId: line.productId,
        lotId: line.lotId,
        sent: toAmount(line.total),
        found: toAmount(found),
      });
      await w.stock(line, { loaded: found });
    }
    const clients = await w.db.need('clients');
    await w.db.visits.bulkAdd(plannedVisits(engine, tour.id, clients, Date.parse(w.at)));

    w.journal({
      id: tour.loadingSlip.transferId,
      kind: 'LOADING',
      documentType: null,
      number: tour.loadingSlip.number,
      clientId: null,
      businessDate: w.date,
      amount: '0.0000',
      method: null,
      sales: null,
      proof: null,
      print: slipSnapshot(w, {
        slipType: 'LOADING',
        number: tour.loadingSlip.number,
        from: tour.warehouse.name,
        to: tour.vehicle.plate,
        openingCash: toAmount(input.openingCash),
        lines: slipLines([...planned.values()], products),
        notes: null,
        proof: null,
      }),
    });
    const difference = D(input.openingCash).minus(cashbox.openingBalance);
    return {
      payload: {
        transferId: tour.loadingSlip.transferId,
        load: confirmed,
        // Told to the office, and settled with the driver there. The drawer starts as planned.
        openingCash: { planned: cashbox.openingBalance, found: toAmount(input.openingCash) },
        odometer: input.odometer,
      },
      result: { shortage: confirmed.some((c) => c.sent !== c.found), cash: toAmount(difference) },
    };
  });

function slipLines(
  lines: readonly {
    readonly productId: string;
    readonly packagingId: string | null;
    readonly packagingQuantity: Amount;
    readonly quantity: Amount;
    readonly lotNumber: string | null;
    readonly expiryDate: string | null;
  }[],
  products: ReadonlyMap<string, TourProduct>,
) {
  return lines.flatMap((l) => {
    const product = products.get(l.productId);
    if (!product) return [];
    const base = product.packagings.find((p) => p.isBase);
    const packaging = product.packagings.find((p) => p.id === l.packagingId) ?? base;
    return [
      {
        sku: product.sku,
        nameFr: product.nameFr,
        nameAr: product.nameAr,
        packagingLabel: packaging?.labelFr ?? '',
        packagingLabelAr: packaging?.labelAr ?? null,
        packagingQuantity: l.packagingQuantity,
        baseQuantity: l.quantity,
        baseUnit: base?.labelFr ?? '',
        baseUnitAr: base?.labelAr ?? null,
        lotNumber: l.lotNumber,
        expiryDate: l.expiryDate,
      },
    ];
  });
}

/** What the drawer should hold, for the closing screen and for the closing itself. */
export function cashSummary(input: {
  readonly opening: string;
  readonly rows: readonly CashRow[];
  readonly counted: Amount;
}) {
  const cash = input.rows.filter((r) => r.method === 'CASH');
  const total = (rows: readonly CashRow[]) => sum(rows.map((r) => r.amount));
  const ins = cash.filter((r) => r.direction === 'IN');
  const outs = cash.filter((r) => r.direction === 'OUT');
  const stamp = sum(ins.map((r) => r.stampDuty));
  const totals = closeCash({
    opening: input.opening,
    entries: ins.map((r) => r.amount),
    withdrawals: outs.map((r) => r.amount),
    counted: input.counted,
  });
  const { rounding } = cashDayTotals(
    D(input.opening),
    cash.map(({ kind, direction, amount, stampDuty }) => ({
      kind,
      direction,
      amount: D(amount),
      stampDuty: D(stampDuty),
    })),
  );
  const isRounding = isRoundingGap(totals.difference, rounding);
  return {
    ...totals,
    /** Only centimes that nobody could pay: the driver has nothing to explain. */
    isRounding,
    isGap: !totals.difference.isZero() && !isRounding,
    receipts: total(ins.filter((r) => r.kind === 'CUSTOMER_RECEIPT')).minus(stamp),
    stamp,
    expenses: total(outs.filter((r) => r.kind === 'EXPENSE')),
    checks: total(input.rows.filter((r) => r.method === 'CHECK')),
    checkCount: input.rows.filter((r) => r.method === 'CHECK').length,
  };
}

const rangeOf = (numbers: readonly string[]) => {
  const sorted = [...numbers].sort();
  return { first: sorted[0] ?? null, last: sorted.at(-1) ?? null };
};

const unclosed = (w: Writer) => w.db.cash.filter((c) => c.closingId === null).toArray();

/** Clôture Z of the van's cashbox. Returns the closing and the difference it recorded. */
async function closeDay(
  w: Writer,
  input: { readonly counts: Counts; readonly reason: string },
): Promise<{ readonly closing: DailyClosingRecord; readonly difference: unknown }> {
  const businessDate = w.cashDate;
  const { cash } = w.state;
  const counted = countedCash(input.counts);
  const rows = await unclosed(w);
  const figures = cashSummary({ opening: cash.opening, rows, counted });
  const reason = input.reason.trim();
  if (figures.isGap && reason.length < 3) throw new Refusal('REASON_REQUIRED');

  const correction = figures.difference.isZero()
    ? null
    : await w.money({
        kind: 'CASH_DIFFERENCE',
        direction: figures.difference.gt(0) ? 'IN' : 'OUT',
        method: 'CASH',
        amount: figures.difference.abs(),
        reference: null,
        label: figures.isRounding
          ? `Arrondi de caisse du ${businessDate.split('-').reverse().join('/')}`
          : reason,
        payment: null,
        allocations: [],
        instrument: null,
        stampDuty: ZERO,
        ruleset: null,
      });

  const sales = (await w.db.journal.where('tourId').equals(w.tour.id).toArray()).filter(
    (j): j is JournalRow & { sales: NonNullable<JournalRow['sales']> } =>
      j.sales !== null && BigInt(j.proof?.sequenceNo ?? '0') > BigInt(cash.closedThrough),
  );
  const receipts = (await w.db.journal.where('tourId').equals(w.tour.id).toArray()).filter(
    (j) =>
      j.number !== null &&
      j.kind !== 'LOADING' &&
      BigInt(j.proof?.sequenceNo ?? '0') > BigInt(cash.closedThrough),
  );
  const lines: DailyClosingRecord['lines'][number][] = [];
  const line = (
    kind: string,
    key: string,
    part: Partial<Omit<DailyClosingRecord['lines'][number], 'kind' | 'key'>>,
  ) =>
    lines.push({
      kind,
      key,
      count: 0,
      in: ZERO,
      out: ZERO,
      tvaBase: ZERO,
      tvaAmount: ZERO,
      firstNumber: null,
      lastNumber: null,
      ...part,
    });
  const grouped = (kind: string, keyOf: (r: CashRow) => string) => {
    for (const key of new Set(rows.map(keyOf))) {
      const own = rows.filter((r) => keyOf(r) === key);
      line(kind, key, {
        count: own.length,
        in: sum(own.filter((r) => r.direction === 'IN').map((r) => r.amount)),
        out: sum(own.filter((r) => r.direction === 'OUT').map((r) => r.amount)),
      });
    }
  };
  grouped('PAYMENT_MODE', (r) => r.method);
  grouped('TRANSACTION_KIND', (r) => r.kind);
  const rates = sales.flatMap((s) => s.sales.byRate);
  for (const code of new Set(rates.map((r) => r.tvaCode))) {
    const own = rates.filter((r) => r.tvaCode === code);
    line('TVA_RATE', code, {
      count: own.length,
      tvaBase: sum(own.map((r) => r.base)),
      tvaAmount: sum(own.map((r) => r.tva)),
    });
  }
  for (const type of new Set(receipts.map((r) => r.documentType ?? ''))) {
    const own = receipts.filter((r) => r.documentType === type);
    const { first, last } = rangeOf(own.map((r) => r.number ?? ''));
    line('SERIES', type, { count: own.length, firstNumber: first, lastNumber: last });
  }

  const salesTtc = sum(sales.map((s) => s.sales.ttc));
  const zNumber = (BigInt(cash.zNumber) + 1n).toString();
  const cumulative = runningTotal(cash.cumulativeSalesTtc, salesTtc, ZERO);
  const nothing = w.state.head.sequenceNo === cash.closedThrough;
  const closing: DailyClosingRecord = {
    id: w.id(),
    tenantId: w.scope.tenantId,
    dossierId: w.scope.dossierId,
    nodeId: w.device.nodeId,
    account: { id: w.tour.cashbox.id, code: w.tour.cashbox.code },
    zNumber,
    businessDate,
    coversFrom:
      cash.lastClosedOn !== null && cash.lastClosedOn < businessDate
        ? dayAfter(cash.lastClosedOn)
        : businessDate,
    openingBalance: cash.opening,
    totalIn: figures.totalIn,
    totalOut: figures.totalOut,
    expectedBalance: figures.expected,
    countedBalance: counted,
    difference: figures.difference,
    differenceReason: figures.isGap ? reason : null,
    denominations: Object.fromEntries(
      Object.entries(input.counts).filter(([, count]) => count > 0),
    ),
    salesCount: sales.length,
    avoirCount: 0,
    salesHt: sum(sales.map((s) => s.sales.ht)),
    salesTtc,
    avoirTtc: ZERO,
    totalTva: sum(sales.map((s) => s.sales.tva)),
    totalStampDuty: figures.stamp,
    cumulativeSalesTtc: cumulative,
    firstSequenceNo: nothing ? null : (BigInt(cash.closedThrough) + 1n).toString(),
    lastSequenceNo: nothing ? null : w.state.head.sequenceNo,
    lines,
    closedById: w.tour.driver.userId,
    closedAt: w.at,
  };
  const proof = w.record('daily_closing', closing.id, zNumber, dailyClosingPayload(closing));
  // With the correction, which explains the gap but is not one of the day's own movements.
  await w.db.cash.bulkPut((await unclosed(w)).map((r) => ({ ...r, closingId: closing.id })));
  w.state = {
    ...w.state,
    cash: {
      balance: toAmount(counted),
      opening: toAmount(counted),
      lastClosedOn: businessDate,
      zNumber,
      cumulativeSalesTtc: toAmount(cumulative),
      closedThrough: w.state.head.sequenceNo,
    },
  };
  w.journal({
    id: closing.id,
    kind: 'DAY_CLOSING',
    documentType: null,
    number: `Z-${w.device.code}-${zNumber.padStart(4, '0')}`,
    clientId: null,
    businessDate,
    amount: toAmount(counted),
    method: null,
    sales: null,
    proof: { sequenceNo: proof.sequenceNo, recordHash: proof.recordHash },
    print: zSnapshot(w, { closing, figures, proof }),
  });
  return { closing, difference: correction?.record ?? null };
}

/** Closes the cash of one day of a tour that goes on tomorrow. */
export const closeCashDay = (
  engine: Engine,
  input: { readonly counts: Counts; readonly reason: string },
) =>
  act(engine, 'van.day_closed.v1', { always: true }, async (w) => {
    const { closing, difference } = await closeDay(w, input);
    return { payload: { closing, difference }, result: { id: closing.id } };
  });

export interface StockCount {
  readonly key: string;
  /** Base units, fit for sale. */
  readonly counted: string;
}

/** Loaded, sold, given, returned, and what should be left: the table of the closing screen. */
export const stockDifference = (row: StockRow, counted: Amount): Decimal =>
  D(counted).minus(row.onHand);

/**
 * End of the tour: every product counted, the drawer counted, both signed by the driver. After
 * it the van holds exactly what was counted, and the depot empties it from that figure.
 */
export const closeTour = (
  engine: Engine,
  input: {
    readonly stock: readonly StockCount[];
    readonly counts: Counts;
    readonly checks: { readonly count: number; readonly amount: string };
    readonly odometer: number | null;
    readonly reason: string;
  },
) =>
  act(engine, 'van.tour_closed.v1', { always: true }, async (w) => {
    const counted = new Map(input.stock.map((s) => [s.key, s.counted]));
    const rows = await w.db.stock.where('tourId').equals(w.tour.id).sortBy('key');
    const table = rows.map((row) => {
      const found = counted.get(row.key);
      // Every line is counted. An untouched line is a question, not a zero.
      if (found === undefined || D(found).isNeg()) throw new Refusal('AMOUNT_INVALID');
      return { row, found: D(found), difference: stockDifference(row, found) };
    });
    const reason = input.reason.trim();
    const off = table.filter((t) => !t.difference.isZero());
    if (off.length > 0 && reason.length < 3) throw new Refusal('REASON_REQUIRED');

    const { number } = w.number('STOCK_OPERATION');
    const count: StockOperationRecord = {
      ...w.scope,
      id: w.id(),
      type: 'INVENTORY_COUNT',
      number,
      operationDate: w.date,
      salesDocumentId: null,
      purchaseDocumentId: null,
      transferId: null,
      inventoryCountId: null,
      reversesId: null,
      reason: off.length > 0 ? reason : null,
      movements: off.map((t, index) => ({
        lineNo: index + 1,
        warehouseId: w.tour.warehouse.id,
        productId: t.row.productId,
        lotId: t.row.lotId,
        quantity: t.difference,
        packagingId: null,
        packagingQuantity: null,
        cost: null,
        costOfId: null,
        replacesCostId: null,
        salesLineId: null,
        purchaseLineId: null,
      })),
    };
    const proof = w.record('stock_operation', count.id, number, stockOperationPayload(count));
    const products = new Map((await w.db.need('products')).map((p) => [p.id, p]));
    const back = table.filter((t) => t.found.plus(t.row.damaged).gt(0));
    w.journal({
      id: count.id,
      kind: 'TOUR_CLOSING',
      documentType: 'STOCK_OPERATION',
      number,
      clientId: null,
      businessDate: w.cashDate,
      amount: '0.0000',
      method: null,
      sales: null,
      proof: { sequenceNo: proof.sequenceNo, recordHash: proof.recordHash },
      print:
        back.length === 0
          ? null
          : slipSnapshot(w, {
              slipType: 'UNLOADING',
              number,
              from: w.tour.vehicle.plate,
              to: w.tour.warehouse.name,
              openingCash: null,
              lines: slipLines(
                back.map((t) => ({
                  productId: t.row.productId,
                  packagingId: null,
                  packagingQuantity: t.found.plus(t.row.damaged),
                  quantity: t.found.plus(t.row.damaged),
                  lotNumber: t.row.lotNumber,
                  expiryDate: t.row.expiryDate,
                })),
                products,
              ),
              notes: reason || null,
              proof,
            }),
    });
    const checks = (await unclosed(w)).filter((c) => c.method === 'CHECK');
    const { closing, difference } = await closeDay(w, input);

    const visits = await w.db.visits.where('tourId').equals(w.tour.id).sortBy('position');
    const finished = visits.map((v) => ({
      ...v,
      outcome: v.outcome === 'PENDING' ? ('SKIPPED' as const) : v.outcome,
      leftAt: v.arrivedAt !== null && v.leftAt === null ? w.at : v.leftAt,
    }));
    await w.db.visits.bulkPut(finished);
    w.state = { ...w.state, phase: 'RETURNED' };
    return {
      payload: {
        stock: count,
        counted: table.map((t) => ({
          productId: t.row.productId,
          lotId: t.row.lotId,
          loaded: t.row.loaded,
          sold: t.row.sold,
          free: t.row.free,
          returned: t.row.returned,
          damaged: t.row.damaged,
          expected: t.row.onHand,
          counted: toAmount(t.found),
        })),
        checks: {
          expected: { count: checks.length, amount: toAmount(sum(checks.map((c) => c.amount))) },
          counted: { count: input.checks.count, amount: toAmount(input.checks.amount) },
        },
        closing,
        difference,
        odometer: input.odometer,
        reason: reason || null,
        visits: finished.map(visitPayload),
      },
      result: {
        closingId: closing.id,
        countId: count.id,
        stockIsRight: off.length === 0,
        cashDifference: toAmount(closing.difference),
      },
    };
  });
