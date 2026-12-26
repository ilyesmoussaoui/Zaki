import { DENOMINATIONS, type api } from '@zaki/contracts';
import {
  cashDayTotals,
  countedTotal,
  D,
  isRoundingGap,
  runningTotal,
  toAmount,
  ZERO,
  type CashRounding,
  type DailyClosingRecord,
} from '@zaki/fiscal-engine';
import type { z } from 'zod';
import {
  Prisma,
  recordAudit,
  type $Enums,
  type TenantTx,
} from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import { requirePermissionOrApproval } from '../../auth-rbac/index.js';
import { addDays, startOfDay } from '../domain/business-day.js';
import { invalidField, invalidState } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { getAccount, positionOf, type AccountRow } from '../repository/accounts.js';
import {
  closingPayload,
  lastClosing,
  presentFigures,
  rateKey,
  readClosing,
  STAMP_LINE,
} from '../repository/closings.js';
import { dec, money, newId, toDb, toDbDate } from '../repository/convert.js';
import { recordMovement } from './record-movement.js';

type CloseRequest = z.output<typeof api.dailyClosings.close.body>;
type Line = DailyClosingRecord['lines'][number];
type Draft = Parameters<typeof presentFigures>[0];

const line = (kind: $Enums.ClosingLineKind, key: string, part: Partial<Line>): Line => ({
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

async function getCashbox(tx: TenantTx, v: ValidationScope, id: string): Promise<AccountRow> {
  const account = await getAccount(tx, v, id);
  // A van closes its own cashbox at the end of its tour, on the device.
  if (account.kind !== 'CASHBOX') throw invalidField('accountId', 'cashbox_required');
  if (account.archivedAt) throw invalidState('ARCHIVED');
  return account;
}

/** Everything the closing will state, except what only counting the money can tell. */
async function draftClosing(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  account: AccountRow,
): Promise<{
  figures: Draft;
  canClose: boolean;
  movementIds: string[];
  rounding: CashRounding;
}> {
  const { oldestOpenDay, lastClosedOn } = await positionOf(tx, account);
  const next = lastClosedOn && addDays(lastClosedOn, 1);
  // Days close in order, starting with the oldest that has movements.
  const closesTodayAtMost = next !== null && next > v.fiscalDate ? next : v.fiscalDate;
  const day =
    oldestOpenDay !== null && oldestOpenDay < closesTodayAtMost ? oldestOpenDay : closesTodayAtMost;
  const previous = await lastClosing(tx, account);

  const movements = await tx.treasuryTransaction.findMany({
    where: {
      accountId: account.id,
      dossierId: v.dossierId,
      closingId: null,
      transactionDate: { lte: toDbDate(day) },
    },
  });
  const opening = previous ? dec(previous.countedBalance) : ZERO;
  const cash = cashDayTotals(
    opening,
    movements.map((m) => ({
      kind: m.kind,
      direction: m.direction,
      amount: dec(m.amount),
      stampDuty: dec(m.stampDuty),
    })),
  );

  // Sales are taken by position in the chain. Dates would miss or count twice a late entry.
  const after =
    previous?.lastSequenceNo ?? (await deps.auditIsca.position(tx, v, account.createdAt));
  const isLate = day < v.fiscalDate;
  const reached = await deps.auditIsca.position(
    tx,
    v,
    ...(isLate ? [startOfDay(addDays(day, 1))] : []),
  );
  const through = reached > after ? reached : after;
  const range = { chainId: v.chainId, afterSequenceNo: after, throughSequenceNo: through };
  const sales = await deps.sales.totalsBetween(tx, v, range);
  const otherMethods = await tx.treasuryTransaction.groupBy({
    by: ['mode'],
    where: {
      dossierId: v.dossierId,
      kind: 'CUSTOMER_RECEIPT',
      mode: { not: 'CASH' },
      chainId: v.chainId,
      sequenceNo: { gt: after, lte: through },
    },
    _count: true,
    _sum: { amount: true },
  });

  const lines: Line[] = [
    ...cash.byKind.map(({ kind, ...totals }) => line('TRANSACTION_KIND', kind, totals)),
    ...(cash.stampCount > 0
      ? [
          line('TRANSACTION_KIND', STAMP_LINE, {
            count: cash.stampCount,
            in: cash.stampDuty.gt(0) ? cash.stampDuty : ZERO,
            out: cash.stampDuty.lt(0) ? cash.stampDuty.neg() : ZERO,
          }),
        ]
      : []),
    ...otherMethods.map((m) =>
      line('PAYMENT_MODE', m.mode, {
        count: m._count,
        in: m._sum.amount ? money(m._sum.amount) : ZERO,
      }),
    ),
    ...sales.byRate.map((r) =>
      line('TVA_RATE', rateKey(r.tvaCode, r.rate), { tvaBase: r.baseHt, tvaAmount: r.tva }),
    ),
    ...sales.numbers.map((n) =>
      line('SERIES', n.documentType, { firstNumber: n.first, lastNumber: n.last }),
    ),
  ];
  return {
    canClose: next === null || day >= next ? day <= v.fiscalDate : false,
    movementIds: movements.map((m) => m.id),
    rounding: cash.rounding,
    figures: {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      nodeId: v.nodeId,
      account: { id: account.id, code: account.code },
      zNumber: String((previous?.zNumber ?? 0n) + 1n),
      businessDate: day,
      coversFrom: next ?? oldestOpenDay ?? day,
      openingBalance: opening,
      totalIn: cash.totalIn,
      totalOut: cash.totalOut,
      expectedBalance: cash.expected,
      salesCount: sales.salesCount,
      avoirCount: sales.avoirCount,
      // Net of avoirs. The two TTC figures stay apart, so both can be read.
      salesHt: D(sales.salesHt).minus(sales.avoirHt),
      totalTva: D(sales.salesTva).minus(sales.avoirTva),
      salesTtc: sales.salesTtc,
      avoirTtc: sales.avoirTtc,
      totalStampDuty: cash.stampDuty,
      cumulativeSalesTtc: runningTotal(
        previous ? dec(previous.cumulativeSalesTtc) : ZERO,
        sales.salesTtc,
        sales.avoirTtc,
      ),
      firstSequenceNo: through > after ? String(after + 1n) : null,
      lastSequenceNo: String(through),
      lines,
    },
  };
}

export async function previewClosing(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  accountId: string,
) {
  // The figures are read under the lock of the chain, which a support session cannot take.
  if (request.identity.impersonation) throw new AppError('tenant.read_only');
  const v = await deps.auditIsca.begin(tx, inDossier(request));
  const account = await getCashbox(tx, v, accountId);
  const { figures, canClose, rounding } = await draftClosing(deps, tx, v, account);
  return {
    ...presentFigures(figures, account.name),
    denominations: [...DENOMINATIONS],
    rounding: { missing: toAmount(rounding.missing), extra: toAmount(rounding.extra) },
    canClose,
  };
}

export async function closeDay(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  body: CloseRequest,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const account = await getCashbox(tx, v, body.accountId);
  const { figures, canClose, movementIds, rounding } = await draftClosing(deps, tx, v, account);
  const { businessDate, expectedBalance } = figures;
  if (!canClose || businessDate !== body.businessDate) {
    throw new AppError('treasury.day_not_open', { params: { businessDate } });
  }
  const expected = toAmount(expectedBalance);
  if (!D(body.expected).eq(expected)) {
    throw new AppError('treasury.expected_changed', { params: { expected } });
  }

  const counted = countedTotal(body.counts);
  const difference = counted.minus(expected);
  const reason = body.differenceReason ?? null;
  const isRounding = isRoundingGap(difference, rounding);
  const isGap = !difference.isZero() && !isRounding;
  let approvedBy: string | null = null;
  if (isGap) {
    if (!reason) {
      throw new AppError('treasury.difference_reason_required', {
        params: { difference: toAmount(difference) },
      });
    }
    approvedBy = await requirePermissionOrApproval(tx, request, {
      permission: 'treasury.closing.difference',
      subjectType: 'treasury_account',
      subjectId: account.id,
      facts: { businessDate, expected, counted: toAmount(counted) },
    });
  }
  if (!difference.isZero()) {
    const movement = await recordMovement(deps, tx, v, {
      account,
      kind: 'CASH_DIFFERENCE',
      direction: difference.gt(0) ? 'IN' : 'OUT',
      mode: 'CASH',
      amount: difference.abs(),
      label: `${isRounding ? 'Arrondi' : 'Écart'} de caisse du ${businessDate.split('-').reverse().join('/')}`,
      closingDay: businessDate,
      fact: true,
    });
    movementIds.push(movement.id);
  }

  const closedById = request.identity.userId;
  const record: DailyClosingRecord = {
    ...figures,
    id: await newId(tx),
    countedBalance: counted,
    difference,
    // Without a reason, the difference is only rounding: see `isRounding` in the repository.
    differenceReason: isGap ? reason : null,
    denominations: Object.fromEntries(
      Object.entries(body.counts).flatMap(([value, n]) => (n ? [[value, n]] : [])),
    ),
    closedById,
    closedAt: v.now.toISOString(),
  };
  const stamp = await deps.auditIsca.append(tx, v, {
    type: 'DAILY_CLOSING',
    id: record.id,
    documentNumber: record.zNumber,
    payload: closingPayload(record),
  });
  await saveClosing(tx, record, stamp);
  await tx.treasuryTransaction.updateMany({
    where: { id: { in: movementIds }, dossierId: v.dossierId, closingId: null },
    data: { closingId: record.id },
  });
  if (isGap) {
    await recordAudit(tx, request, {
      action: 'treasury.cash_difference.accepted',
      entityType: 'treasury_account',
      entityId: account.id,
      reason,
      after: {
        businessDate,
        expected,
        counted: toAmount(counted),
        difference: toAmount(difference),
        approvedBy,
      },
    });
  }
  await announceClosing(tx, record, account.name);
  return readClosing(tx, ctx, record.id);
}

/** Alerts the owner and seals the chain. A van's closing is announced like any other. */
export async function announceClosing(
  tx: TenantTx,
  r: DailyClosingRecord,
  accountName: string,
): Promise<void> {
  const difference = D(r.difference);
  await publishDomainEvent(tx, {
    tenantId: r.tenantId,
    dossierId: r.dossierId,
    type: 'treasury.day.closed.v1',
    aggregateType: 'daily_closing',
    aggregateId: r.id,
    payload: {
      date: r.businessDate,
      number: r.zNumber,
      label: `Clôture Z n° ${r.zNumber}, ${accountName}`,
      accountId: r.account.id,
      accountName,
      expected: toAmount(r.expectedBalance),
      counted: toAmount(r.countedBalance),
      difference: toAmount(difference),
      isRounding: !difference.isZero() && r.differenceReason === null,
    },
  });
}

/** Writes a closing exactly as it was hashed. Also used for the closings of a van. */
export async function saveClosing(
  tx: TenantTx,
  r: DailyClosingRecord,
  stamp: {
    readonly chainId: string;
    readonly sequenceNo: bigint;
    readonly prevHash: string;
    readonly recordHash: string;
    readonly occurredAt: Date;
  },
): Promise<void> {
  const owner = { tenantId: r.tenantId, dossierId: r.dossierId };
  const db = (value: DailyClosingRecord['totalIn']) => toDb(D(value));
  await tx.dailyClosing.create({
    data: {
      ...owner,
      id: r.id,
      accountId: r.account.id,
      nodeId: r.nodeId,
      businessDate: toDbDate(r.businessDate),
      coversFrom: toDbDate(r.coversFrom),
      zNumber: BigInt(r.zNumber),
      openingBalance: db(r.openingBalance),
      totalIn: db(r.totalIn),
      totalOut: db(r.totalOut),
      expectedBalance: db(r.expectedBalance),
      countedBalance: db(r.countedBalance),
      difference: db(r.difference),
      differenceReason: r.differenceReason,
      salesCount: r.salesCount,
      avoirCount: r.avoirCount,
      salesHt: db(r.salesHt),
      salesTtc: db(r.salesTtc),
      avoirTtc: db(r.avoirTtc),
      totalTva: db(r.totalTva),
      totalStampDuty: db(r.totalStampDuty),
      cumulativeSalesTtc: db(r.cumulativeSalesTtc),
      firstSequenceNo: r.firstSequenceNo === null ? null : BigInt(r.firstSequenceNo),
      lastSequenceNo: r.lastSequenceNo === null ? null : BigInt(r.lastSequenceNo),
      denominations: r.denominations ?? Prisma.DbNull,
      closedById: r.closedById,
      closedAt: stamp.occurredAt,
      chainId: stamp.chainId,
      sequenceNo: stamp.sequenceNo,
      prevHash: stamp.prevHash,
      recordHash: stamp.recordHash,
    },
  });
  await tx.dailyClosingLine.createMany({
    data: r.lines.map((l) => ({
      ...owner,
      closingId: r.id,
      lineKind: lineKind(l.kind),
      key: l.key,
      operationsCount: l.count,
      amountIn: db(l.in),
      amountOut: db(l.out),
      tvaBase: db(l.tvaBase),
      tvaAmount: db(l.tvaAmount),
      firstNumber: l.firstNumber,
      lastNumber: l.lastNumber,
    })),
  });
}

const LINE_KINDS = ['PAYMENT_MODE', 'TRANSACTION_KIND', 'TVA_RATE', 'SERIES'] as const;
function lineKind(value: string): $Enums.ClosingLineKind {
  const kind = LINE_KINDS.find((k) => k === value);
  if (!kind) throw invalidField('lines', 'unknown_kind');
  return kind;
}
