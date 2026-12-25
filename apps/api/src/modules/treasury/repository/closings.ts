import type { api } from '@zaki/contracts';
import { D, dailyClosingPayload, toAmount, type DailyClosingRecord } from '@zaki/fiscal-engine';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { decodeCursor, encodeCursor, type DossierContext } from '../../../platform/kernel/index.js';
import type { ChainRecord } from '../../audit-isca/index.js';
import { userNames } from '../../auth-rbac/index.js';
import { notFound } from '../failures.js';
import { byDate, dec, isoDate, money, page, toDbDate } from './convert.js';

const stored = {
  account: { select: { id: true, code: true, name: true } },
  dailyClosingLines: true,
} satisfies Prisma.DailyClosingInclude;
type Stored = Prisma.DailyClosingGetPayload<{ include: typeof stored }>;

const counted = z.record(z.string(), z.int().nonnegative());

/** Marks the stamp duty among the lines of cash movements. */
export const STAMP_LINE = 'STAMP_DUTY';
/** The rate is part of the key: the same code can have two rates across a change of law. */
export const rateKey = (code: string, rate: string): string => `${code}@${toAmount(rate)}`;
const splitRateKey = (key: string) => {
  const at = key.lastIndexOf('@');
  return { code: key.slice(0, at), rate: key.slice(at + 1) };
};

function closingRecord(row: Stored): DailyClosingRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    dossierId: row.dossierId,
    nodeId: row.nodeId,
    account: { id: row.account.id, code: row.account.code },
    zNumber: String(row.zNumber),
    businessDate: isoDate(row.businessDate),
    coversFrom: isoDate(row.coversFrom),
    openingBalance: money(row.openingBalance),
    totalIn: money(row.totalIn),
    totalOut: money(row.totalOut),
    expectedBalance: money(row.expectedBalance),
    countedBalance: money(row.countedBalance),
    difference: money(row.difference),
    differenceReason: row.differenceReason,
    denominations: row.denominations === null ? null : counted.parse(row.denominations),
    salesCount: row.salesCount,
    avoirCount: row.avoirCount,
    salesHt: money(row.salesHt),
    salesTtc: money(row.salesTtc),
    avoirTtc: money(row.avoirTtc),
    totalTva: money(row.totalTva),
    totalStampDuty: money(row.totalStampDuty),
    cumulativeSalesTtc: money(row.cumulativeSalesTtc),
    firstSequenceNo: row.firstSequenceNo === null ? null : String(row.firstSequenceNo),
    lastSequenceNo: row.lastSequenceNo === null ? null : String(row.lastSequenceNo),
    lines: row.dailyClosingLines.map((l) => ({
      kind: l.lineKind,
      key: l.key,
      count: l.operationsCount,
      in: money(l.amountIn),
      out: money(l.amountOut),
      tvaBase: money(l.tvaBase),
      tvaAmount: money(l.tvaAmount),
      firstNumber: l.firstNumber,
      lastNumber: l.lastNumber,
    })),
    closedById: row.closedById,
    closedAt: row.closedAt.toISOString(),
  };
}

type Payload = ChainRecord['payload'];
export const closingPayload = (record: DailyClosingRecord): Payload =>
  dailyClosingPayload(record) as Payload;

/** Used by the verifier: what the stored rows hash to today. */
export async function closingPayloads(
  tx: TenantTx,
  ids: readonly string[],
): Promise<Map<string, Payload>> {
  const rows = await tx.dailyClosing.findMany({
    where: { id: { in: [...ids] } },
    include: stored,
  });
  return new Map(rows.map((row) => [row.id, closingPayload(closingRecord(row))]));
}

type Figures = Omit<z.input<typeof api.closingPreview>, 'denominations' | 'rounding' | 'canClose'>;
/** A closing refuses any other difference without a reason, on the server and on a van. */
const isRounding = (row: { difference: Prisma.Decimal; differenceReason: string | null }) =>
  row.differenceReason === null && !row.difference.isZero();

export const movementKind = z.enum([
  'OPENING',
  'CUSTOMER_RECEIPT',
  'CUSTOMER_REFUND',
  'SUPPLIER_PAYMENT',
  'SUPPLIER_REFUND',
  'EXPENSE',
  'INTERNAL_TRANSFER',
  'CHECK_DEPOSIT',
  'CHECK_BOUNCED',
  'BANK_FEE',
  'PAYROLL',
  'TAX_PAYMENT',
  'CASH_DIFFERENCE',
  'OTHER',
  'REVERSAL',
]);
const method = z.enum(['CASH', 'CHECK', 'DRAFT', 'BANK_TRANSFER', 'CARD', 'CASH_BANK_DEPOSIT']);

/** The preview and the saved closing go through here, so both screens show the same thing. */
export function presentFigures(
  r: Omit<
    DailyClosingRecord,
    | 'id'
    | 'countedBalance'
    | 'difference'
    | 'differenceReason'
    | 'denominations'
    | 'closedById'
    | 'closedAt'
  >,
  accountName: string,
): Figures {
  const lines = (kind: string) => r.lines.filter((l) => l.kind === kind);
  const stamp = lines('TRANSACTION_KIND').find((l) => l.key === STAMP_LINE);
  return {
    accountId: r.account.id,
    accountName,
    zNumber: r.zNumber,
    businessDate: r.businessDate,
    coversFrom: r.coversFrom,
    opening: toAmount(r.openingBalance),
    cash: lines('TRANSACTION_KIND')
      .filter((l) => l.key !== STAMP_LINE)
      .map((l) => ({
        kind: movementKind.parse(l.key),
        count: l.count,
        in: toAmount(l.in),
        out: toAmount(l.out),
      })),
    stampDuty: { count: stamp?.count ?? 0, amount: toAmount(r.totalStampDuty) },
    totalIn: toAmount(r.totalIn),
    totalOut: toAmount(r.totalOut),
    expected: toAmount(r.expectedBalance),
    otherMethods: lines('PAYMENT_MODE').map((l) => ({
      mode: method.parse(l.key),
      count: l.count,
      amount: toAmount(l.in),
    })),
    sales: {
      invoices: r.salesCount,
      avoirs: r.avoirCount,
      ht: toAmount(r.salesHt),
      tva: lines('TVA_RATE').map((l) => ({
        ...splitRateKey(l.key),
        base: toAmount(l.tvaBase),
        amount: toAmount(l.tvaAmount),
      })),
      ttc: toAmount(D(r.salesTtc).minus(r.avoirTtc)),
      invoicedTtc: toAmount(r.salesTtc),
      avoirTtc: toAmount(r.avoirTtc),
    },
    series: lines('SERIES').map((l) => ({
      code: l.key,
      first: l.firstNumber ?? '',
      last: l.lastNumber ?? '',
    })),
    runningTotal: toAmount(r.cumulativeSalesTtc),
    firstSequenceNo: r.firstSequenceNo,
    lastSequenceNo: r.lastSequenceNo,
  };
}

export async function readClosing(
  tx: TenantTx,
  ctx: Pick<DossierContext, 'dossierId'>,
  id: string,
): Promise<z.input<typeof api.dailyClosing>> {
  const row = await tx.dailyClosing.findFirst({
    where: { id, dossierId: ctx.dossierId },
    include: stored,
  });
  if (!row) throw notFound();
  const users = await userNames(tx, [row.closedById]);
  const record = closingRecord(row);
  return {
    ...presentFigures(record, row.account.name),
    id: row.id,
    counted: money(row.countedBalance),
    difference: money(row.difference),
    differenceReason: row.differenceReason,
    isRounding: isRounding(row),
    counts: record.denominations,
    closedBy: users.get(row.closedById) ?? null,
    closedAt: row.closedAt.toISOString(),
    sequenceNo: String(row.sequenceNo ?? ''),
    prevHash: row.prevHash ?? '',
    recordHash: row.recordHash ?? '',
  };
}

export const lastClosing = (tx: TenantTx, account: { id: string; dossierId: string }) =>
  tx.dailyClosing.findFirst({
    where: { accountId: account.id, dossierId: account.dossierId },
    orderBy: { businessDate: 'desc' },
  });

const cursorKey = z.object({ d: z.iso.date(), id: z.uuid() });

export async function listClosings(
  tx: TenantTx,
  ctx: DossierContext,
  f: z.output<typeof api.dailyClosings.list.query>,
) {
  const after = f.cursor && decodeCursor(cursorKey, f.cursor);
  const rows = await tx.dailyClosing.findMany({
    where: {
      dossierId: ctx.dossierId,
      ...(f.accountId ? { accountId: f.accountId } : {}),
      ...(f.q ? { account: { name: { contains: f.q, mode: 'insensitive' } } } : {}),
      businessDate: byDate(f.from, f.to) ?? {},
      ...(after
        ? {
            OR: [
              { businessDate: { lt: toDbDate(after.d) } },
              { businessDate: toDbDate(after.d), id: { lt: after.id } },
            ],
          }
        : {}),
    },
    include: { account: { select: { name: true } } },
    orderBy: [{ businessDate: 'desc' }, { id: 'desc' }],
    take: f.limit + 1,
  });
  const { items, nextCursor } = page(rows, f.limit, (r) =>
    encodeCursor({ d: isoDate(r.businessDate), id: r.id }),
  );
  const users = await userNames(
    tx,
    items.map((r) => r.closedById),
  );
  return {
    items: items.map((r) => ({
      id: r.id,
      accountId: r.accountId,
      accountName: r.account.name,
      zNumber: String(r.zNumber),
      businessDate: isoDate(r.businessDate),
      expected: money(r.expectedBalance),
      counted: money(r.countedBalance),
      difference: toAmount(dec(r.difference)),
      isRounding: isRounding(r),
      closedBy: users.get(r.closedById) ?? null,
      closedAt: r.closedAt.toISOString(),
    })),
    nextCursor,
  };
}

/** Days of a cashbox with cash movements that no closing covers. */
export async function openCashDays(
  tx: TenantTx,
  dossierId: string,
  { from, to }: { readonly from: string; readonly to: string },
): Promise<number> {
  const days = await tx.treasuryTransaction.groupBy({
    by: ['accountId', 'transactionDate'],
    where: {
      dossierId,
      closingId: null,
      transactionDate: { gte: toDbDate(from), lte: toDbDate(to) },
      account: { kind: 'CASHBOX' },
    },
  });
  return days.length;
}
