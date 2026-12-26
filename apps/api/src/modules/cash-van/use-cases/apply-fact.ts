import type { ChainLink } from '@zaki/contracts';
import { sum } from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import type { ChainStamp } from '../../audit-isca/index.js';
import { D, text4 } from '../../catalog-colisage/index.js';
import type { Fact, FactOf, MoneyFact, ReceiptFact, VisitFact } from '../domain/facts.js';
import { numberValueOf } from '../domain/records.js';
import type { CashVanDeps, ReportedAnomaly } from '../ports.js';

export type TourRow = Prisma.VanTourGetPayload<{ include: { vehicle: true; driver: true } }>;

/** Something to look at in the office, and the record it is about. */
export interface Finding extends ReportedAnomaly {
  readonly entityType: string;
  readonly entityId: string;
}

export interface Import {
  readonly deps: CashVanDeps;
  readonly tx: TenantTx;
  /** The company's own chain, which was locked first. */
  readonly office: ValidationScope;
  /** The phone's chain, at the time of the action. */
  readonly device: ValidationScope;
  readonly deviceCode: string;
  readonly tour: TourRow;
  readonly records: readonly ChainLink[];
}

/** The records do not fit the tour they claim to belong to. */
export class ForeignRecord extends Error {}

/**
 * Turns one action of the driver into rows of the modules that own them. Nothing is refused for a
 * business rule: the goods have left the truck. What is wrong comes back as a finding.
 */
export async function applyFact(i: Import, fact: Fact): Promise<Finding[]> {
  const findings: Finding[] = [];
  const note = (entityType: string, entityId: string, found: readonly object[]) => {
    for (const row of found) {
      findings.push({ ...(row as ReportedAnomaly), entityType, entityId });
    }
  };
  // The phone's last act was to close the tour, and the office may have counted it since.
  if (i.tour.status === 'RETURNED' || i.tour.status === 'RECONCILED') {
    throw new ForeignRecord('tour.status');
  }
  const chain = await stampsOf(i);

  switch (fact.type) {
    case 'van.tour_started.v1':
      await startTour(i, fact.data, note);
      break;
    case 'van.visit.v1':
      await saveVisits(i, [fact.data.visit], note);
      break;
    case 'van.sale.v1': {
      const { document, stock, receipt } = fact.data;
      if (document.tourId !== i.tour.id) throw new ForeignRecord('document.tourId');
      const sold = await i.deps.sales.importValidated(i.tx, i.device, document, await chain.next());
      note('sales_document', document.id, sold.anomalies);
      note('sales_document', document.id, await importGoods(i, stock, await chain.next(), false));
      await costSale(i, document.id, stock);
      if (receipt) {
        // A BL is no debt yet. Its money waits as an advance for the invoice, as at the counter.
        const isDelivery = document.type === 'BL';
        const settles = isDelivery ? [] : receipt.settles;
        const deliveryId = isDelivery ? document.id : undefined;
        await importReceipt(i, { ...receipt, settles }, await chain.next(), note, deliveryId);
      }
      await saveVisits(i, [fact.data.visit], note);
      break;
    }
    case 'van.collection.v1':
      await importReceipt(i, fact.data.receipt, await chain.next(), note);
      await saveVisits(i, [fact.data.visit], note);
      break;
    case 'van.return.v1': {
      const { stock, damagedLines, clientId } = fact.data;
      note('stock_operation', stock.id, await importGoods(i, stock, await chain.next(), true));
      // Goods without a credit note: someone in the office has to write it.
      note('stock_operation', stock.id, [
        {
          code: 'CREDIT_NOTE_DUE',
          clientId,
          number: stock.number,
          damagedLines: damagedLines.join(', ') || null,
        },
      ]);
      await saveVisits(i, [fact.data.visit], note);
      break;
    }
    case 'van.expense.v1': {
      const { transaction, categoryId } = fact.data;
      const category = await i.tx.expenseCategory.findFirst({ where: { id: categoryId } });
      if (!category || !transaction.payment) throw new ForeignRecord('categoryId');
      await requireOwnMoney(i, transaction, 'EXPENSE');
      const { anomalies } = await i.deps.treasury.importTransaction(
        i.tx,
        i.device,
        transaction,
        await chain.next(),
        {
          ...details(i, transaction.payment.number),
          // A ticket from the road shows no TVA that can be deducted.
          expense: {
            categoryId,
            amountHt: transaction.payment.amount,
            tvaCode: null,
            tvaAmount: '0.0000',
          },
        },
      );
      note('treasury_transaction', transaction.id, anomalies);
      break;
    }
    case 'van.day_closed.v1':
      await importClosing(i, fact.data, chain, note);
      break;
    case 'van.tour_closed.v1':
      note(
        'stock_operation',
        fact.data.stock.id,
        await importGoods(i, fact.data.stock, await chain.next(), true),
      );
      await importClosing(i, fact.data, chain, note);
      await saveVisits(i, fact.data.visits, note);
      await endTour(i, fact.data, note);
      break;
  }
  chain.finish();
  return findings;
}

type Note = (entityType: string, entityId: string, found: readonly object[]) => void;

/** Hands out the chain entries one by one, in the order the phone wrote them. */
async function stampsOf({ deps, tx, device, records }: Import) {
  let used = 0;
  return {
    async next(): Promise<ChainStamp> {
      const link = records[used];
      if (!link) throw new Error('More records than chain entries');
      used += 1;
      return deps.audit.importEntry(tx, device, link);
    },
    finish(): void {
      if (used !== records.length) throw new Error('A chain entry was left out');
    },
  };
}
type Chain = Awaited<ReturnType<typeof stampsOf>>;

const details = ({ tour, deviceCode }: Import, number: string | null) => ({
  tourId: tour.id,
  salesRepId: tour.driverId,
  number: number === null ? null : { seriesCode: deviceCode, value: numberValueOf(number) },
  settles: [],
  check: null,
  expense: null,
});

/**
 * A driver holds one drawer and hands in checks. A signed record that moves any other money would
 * let whoever has the phone empty the office's cashboxes on paper.
 */
async function requireOwnMoney(
  { tx, tour }: Import,
  { account, kind, direction, method }: MoneyFact,
  expected: MoneyFact['kind'],
): Promise<void> {
  const ways = { CUSTOMER_RECEIPT: 'IN', EXPENSE: 'OUT', CASH_DIFFERENCE: null } as const;
  const way = ways[expected];
  if (kind !== expected) throw new ForeignRecord('transaction.kind');
  if (way && direction !== way) throw new ForeignRecord('transaction.direction');
  if (method === 'CASH') {
    if (account.id !== tour.vehicle.cashboxId) throw new ForeignRecord('transaction.account');
    return;
  }
  if (expected !== 'CUSTOMER_RECEIPT') throw new ForeignRecord('transaction.method');
  const portfolio = await tx.treasuryAccount.findFirst({
    where: { id: account.id, dossierId: tour.dossierId, kind: 'CHECK_PORTFOLIO' },
    select: { id: true },
  });
  if (!portfolio) throw new ForeignRecord('transaction.account');
}

async function importReceipt(
  i: Import,
  { transaction, settles }: ReceiptFact,
  stamp: ChainStamp,
  note: Note,
  deliveryId?: string,
): Promise<void> {
  const { payment, instrument } = transaction;
  if (!payment) throw new ForeignRecord('receipt.transaction.payment');
  await requireOwnMoney(i, transaction, 'CUSTOMER_RECEIPT');
  const { anomalies } = await i.deps.treasury.importTransaction(
    i.tx,
    i.device,
    transaction,
    stamp,
    {
      ...details(i, payment.number),
      settles: settles.map((s) => ({ salesDocumentId: s.documentId, amount: s.amount })),
      ...(deliveryId === undefined ? {} : { deliveryId }),
      check: instrument && { issuedOn: payment.date, drawerName: null, drawerRib: null },
    },
  );
  note('payment', payment.id, anomalies);
}

async function importGoods(
  i: Import,
  record: FactOf<'van.sale.v1'>['stock'],
  stamp: ChainStamp,
  isNumbered: boolean,
): Promise<readonly object[]> {
  if (record.movements.some((m) => m.warehouseId !== i.tour.vehicle.warehouseId)) {
    throw new ForeignRecord('stock.movements.warehouseId');
  }
  if (isNumbered !== (record.number !== null)) throw new ForeignRecord('stock.number');
  let series = null;
  if (record.number !== null) {
    const taken = await i.deps.fiscal.importNumber(i.tx, i.device, {
      documentType: 'STOCK_OPERATION',
      seriesCode: i.deviceCode,
      issueDate: record.operationDate,
      numberValue: numberValueOf(record.number),
    });
    if (taken.number !== record.number) throw new ForeignRecord('stock.number');
    series = { seriesId: taken.seriesId, numberValue: taken.numberValue };
  }
  // The record stays on the phone's chain. Its value is worked out on the company's.
  const { anomalies } = await i.deps.stock.importOperation(i.tx, i.office, {
    record,
    stamp,
    series,
  });
  return anomalies;
}

/** The phone never knows a cost. The office gives the sale its margin once the goods are valued. */
async function costSale(
  { deps, tx, office }: Import,
  salesDocumentId: string,
  stock: FactOf<'van.sale.v1'>['stock'],
): Promise<void> {
  const moved = await tx.stockMovement.findMany({
    where: { operationId: stock.id },
    select: { id: true, salesLineId: true },
  });
  const values = await tx.stockMovement.findMany({
    where: { costOfId: { in: moved.map((m) => m.id) } },
    select: { costOfId: true, unitCost: true },
  });
  const costOf = new Map(values.map((row) => [row.costOfId, row.unitCost]));
  // Every lot of one line left the van at the same average cost.
  const lines = new Map(
    moved.flatMap(({ id, salesLineId }) => {
      const cost = costOf.get(id);
      return salesLineId && cost ? [[salesLineId, text4(D(cost))] as const] : [];
    }),
  );
  await deps.sales.recordCosts(tx, office, {
    salesDocumentId,
    lines: [...lines].map(([salesLineId, unitCost]) => ({ salesLineId, unitCost })),
  });
}

async function importClosing(
  i: Import,
  { closing, difference }: Pick<FactOf<'van.day_closed.v1'>, 'closing' | 'difference'>,
  chain: Chain,
  note: Note,
): Promise<void> {
  if (closing.account.id !== i.tour.vehicle.cashboxId || closing.nodeId !== i.device.nodeId) {
    throw new ForeignRecord('closing.account');
  }
  if (difference) {
    await requireOwnMoney(i, difference, 'CASH_DIFFERENCE');
    const stamp = await chain.next();
    const { anomalies } = await i.deps.treasury.importTransaction(
      i.tx,
      i.device,
      difference,
      stamp,
      details(i, null),
    );
    note('treasury_transaction', difference.id, anomalies);
  }
  const { anomalies } = await i.deps.treasury.importClosing(
    i.tx,
    i.device,
    closing,
    await chain.next(),
  );
  note('daily_closing', closing.id, anomalies);
}

async function startTour(
  i: Import,
  { transferId, load, openingCash, odometer }: FactOf<'van.tour_started.v1'>,
  note: Note,
): Promise<void> {
  const { tx, tour, office, device } = i;
  const transfer = await tx.stockTransfer.findFirst({
    where: { id: transferId, tourId: tour.id, kind: 'VAN_LOADING' },
  });
  if (!transfer) throw new ForeignRecord('transferId');
  if (transfer.status === 'IN_TRANSIT') {
    // What the driver did not find stays at the depot, which has to explain it.
    await i.deps.stock.receive(tx, office, {
      transferId,
      lines: load.map((l) => ({
        productId: l.productId,
        lotId: l.lotId,
        quantity: text4(D(l.found)),
        ...(D(l.found).eq(l.sent) ? {} : { reason: 'Écart constaté au départ de la tournée' }),
      })),
      missing: 'SEND_BACK',
    });
  } else {
    // Cancelled in the office while the van was already gone.
    note('van_tour', tour.id, [{ code: 'STARTED_AFTER_CANCEL' }]);
  }
  for (const l of load) {
    if (D(l.found).eq(l.sent)) continue;
    note('stock_transfer', transferId, [
      { code: 'LOAD_DIFFERS', productId: l.productId, expected: l.sent, found: l.found },
    ]);
  }
  if (!D(openingCash.found).eq(openingCash.planned)) {
    note('van_tour', tour.id, [
      { code: 'OPENING_CASH_DIFFERS', expected: openingCash.planned, found: openingCash.found },
    ]);
  }
  await moveTour(i, { status: 'OPEN', startedAt: device.now, odometerStart: odometer });
}

async function endTour(i: Import, fact: FactOf<'van.tour_closed.v1'>, note: Note): Promise<void> {
  const { tx, tour, office, device } = i;
  const { closing, checks, counted } = fact;
  const costs = new Map(
    (
      await tx.productCost.findMany({
        where: { dossierId: tour.dossierId, productId: { in: counted.map((c) => c.productId) } },
      })
    ).map((row) => [row.productId, D(row.pmp)]),
  );
  const own = { tenantId: tour.tenantId, dossierId: tour.dossierId };
  const lines = counted.map((c) => {
    const unitCost = costs.get(c.productId) ?? D('0');
    // Broken goods are on the truck too, although they are not sold again.
    const returned = D(c.returned).plus(c.damaged);
    const expected = D(c.loaded).minus(c.sold).minus(c.free).plus(returned);
    const found = D(c.counted).plus(c.damaged);
    return { c, unitCost, returned, expected, found, difference: found.minus(expected) };
  });
  const { id: reconciliationId } = await tx.tourReconciliation.create({
    data: {
      ...own,
      tourId: tour.id,
      expectedCash: text4(D(closing.expectedBalance)),
      countedCash: text4(D(closing.countedBalance)),
      cashDifference: text4(D(closing.countedBalance).minus(closing.expectedBalance)),
      expectedChecks: text4(D(checks.expected.amount)),
      countedChecks: text4(D(checks.counted.amount)),
      stockDifferenceValue: text4(sum(lines.map((l) => l.difference.times(l.unitCost)))),
      comment: fact.reason,
      createdAt: office.now,
    },
  });
  await tx.tourReconciliationLine.createMany({
    data: lines.map(({ c, unitCost, returned, expected, found, difference }) => ({
      ...own,
      reconciliationId,
      productId: c.productId,
      lotId: c.lotId,
      loadedQuantity: text4(D(c.loaded)),
      soldQuantity: text4(D(c.sold)),
      freeQuantity: text4(D(c.free)),
      returnedByCustomers: text4(returned),
      expectedQuantity: text4(expected),
      countedQuantity: text4(found),
      differenceQuantity: text4(difference),
      unitCost: text4(unitCost),
      createdAt: office.now,
    })),
  });
  if (!D(checks.counted.amount).eq(checks.expected.amount)) {
    note('van_tour', tour.id, [
      { code: 'CHECKS_DIFFER', expected: checks.expected.amount, found: checks.counted.amount },
    ]);
  }
  await moveTour(i, { status: 'RETURNED', returnedAt: device.now, odometerEnd: fact.odometer });
}

const moveTour = ({ tx, tour }: Import, data: Prisma.VanTourUncheckedUpdateManyInput) =>
  tx.vanTour.updateMany({
    where: { id: tour.id },
    data: { ...data, version: { increment: 1 } },
  });

async function saveVisits(i: Import, visits: readonly VisitFact[], note: Note): Promise<void> {
  const { tx, tour, office } = i;
  const known = new Set(
    (
      await tx.partner.findMany({
        where: { id: { in: visits.map((v) => v.clientId) } },
        select: { id: true },
      })
    ).map((row) => row.id),
  );
  for (const v of visits) {
    if (!known.has(v.clientId)) {
      note('van_tour', tour.id, [{ code: 'UNKNOWN_PARTNER', clientId: v.clientId }]);
      continue;
    }
    const data = {
      position: v.position,
      outcome: v.outcome,
      noSaleReason: v.reason?.slice(0, 200) ?? null,
      arrivedAt: v.arrivedAt && new Date(v.arrivedAt),
      leftAt: v.leftAt && new Date(v.leftAt),
      latitude: v.gps?.latitude ?? null,
      longitude: v.gps?.longitude ?? null,
      gpsAccuracyM: v.gps ? Math.min(Number(v.gps.accuracy), 1_000_000) : null,
    };
    const { count } = await tx.tourVisit.updateMany({
      where: { id: v.id, tourId: tour.id },
      data,
    });
    if (count > 0) continue;
    await tx.tourVisit.create({
      data: {
        ...data,
        tenantId: tour.tenantId,
        dossierId: tour.dossierId,
        id: v.id,
        tourId: tour.id,
        partnerId: v.clientId,
        createdAt: office.now,
      },
    });
  }
}
