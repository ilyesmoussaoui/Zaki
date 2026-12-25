import type { api } from '@zaki/contracts';
import { sha256Hex } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import type { ChainRecord, ChainSerializer } from '../../audit-isca/index.js';
import { creditSide, debitSide, toAmount, ZERO, type Decimal } from '../domain/amounts.js';
import { nextYearStart, toText } from '../domain/calendar.js';
import { assertBalanced } from '../domain/posting.js';
import { net } from '../domain/trial-balance.js';
import type { ScfDeps } from '../ports.js';
import * as queries from '../report-queries.js';
import * as repo from '../repository.js';
import { accountBalances } from './balances.js';

type Period = z.input<typeof api.accountingPeriod>;

async function presentPeriods(
  tx: TenantTx,
  c: repo.Company,
): Promise<(Period & { yearId: string })[]> {
  const rows = await tx.accountingPeriod.findMany({
    where: { dossierId: c.dossierId },
    orderBy: { startsOn: 'asc' },
    include: { lockedBy: { select: { fullName: true } } },
  });
  const figures = new Map((await queries.periodFigures(tx, c)).map((f) => [f.id, f]));
  return rows.map((p) => {
    const f = figures.get(p.id);
    return {
      yearId: p.fiscalYearId,
      id: p.id,
      periodNo: p.periodNo,
      startsOn: toText(p.startsOn),
      endsOn: toText(p.endsOn),
      status: p.status,
      entries: Number(f?.entries ?? 0),
      drafts: Number(f?.drafts ?? 0),
      waiting: Number(f?.waiting ?? 0),
      debit: f?.debit ?? '0.0000',
      lockedAt: p.lockedAt?.toISOString() ?? null,
      lockedBy: p.lockedBy?.fullName ?? null,
      recordHash: p.recordHash?.trim() ?? null,
      version: p.version,
    };
  });
}

function strip(row: Period & { yearId?: string }): Period {
  const period = { ...row };
  delete period.yearId;
  return period;
}

export function listYears(deps: ScfDeps, ctx: TenantContext) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const periods = await presentPeriods(tx, c);
    const years = await tx.fiscalYear.findMany({
      where: { dossierId: c.dossierId },
      orderBy: { startsOn: 'desc' },
    });
    return {
      items: years.map((y) => ({
        id: y.id,
        label: y.label,
        startsOn: toText(y.startsOn),
        endsOn: toText(y.endsOn),
        status: y.status,
        closedAt: y.closedAt?.toISOString() ?? null,
        version: y.version,
        periods: periods.filter((p) => p.yearId === y.id).map(strip),
      })),
    };
  });
}

const findPeriod = async (tx: TenantTx, c: repo.Company, id: string) =>
  repo.found((await presentPeriods(tx, c)).find((p) => p.id === id));

function requireOpenable(period: Period): void {
  if (period.status === 'LOCKED') throw new AppError('accounting.period_locked');
}
/** Nothing may be left behind in a month that stops accepting entries. */
function requireEmptyQueue(period: Period): void {
  const count = period.drafts + period.waiting;
  if (count > 0) throw new AppError('accounting.period_not_ready', { params: { count } });
}

export function setPeriodStatus(
  deps: ScfDeps,
  id: string,
  version: number,
  status: 'OPEN' | 'CLOSED',
  ctx: TenantContext,
) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const before = await findPeriod(tx, c, id);
    requireOpenable(before);
    if (status === 'CLOSED') requireEmptyQueue(before);
    repo.changed(
      await tx.accountingPeriod.updateMany({
        where: {
          id,
          dossierId: c.dossierId,
          version,
          status: status === 'OPEN' ? 'CLOSED' : 'OPEN',
        },
        data: { status, version: { increment: 1 } },
      }),
    );
    await recordAudit(tx, ctx, {
      action: status === 'OPEN' ? 'accounting.period.reopened' : 'accounting.period.closed',
      entityType: 'AccountingPeriod',
      entityId: id,
      after: { startsOn: before.startsOn },
    });
    return strip(await findPeriod(tx, c, id));
  });
}

/**
 * Content of the chain record. The totals say what the month was worth, and the digest of its
 * lines says that not one of them has changed since.
 */
async function lockPayload(
  tx: TenantTx,
  c: repo.Company,
  period: { readonly id: string; readonly startsOn: string; readonly endsOn: string },
): Promise<ChainRecord['payload']> {
  const range = { from: period.startsOn, to: period.endsOn };
  const lines = await queries.exportLines(tx, c, range, 'JOURNAL');
  const journals = await queries.journalTotals(tx, c, range);
  const digest = lines.map((l) =>
    [
      l.journal_code,
      l.entry_no,
      l.line_no,
      l.entry_date,
      l.document_date,
      l.reference,
      l.label,
      l.code,
      l.partner_id,
      l.debit,
      l.credit,
      l.due_date,
    ].map((v) => (v === null ? null : String(v))),
  );
  return {
    schema: 'accounting_period_lock.v1',
    dossierId: c.dossierId,
    periodId: period.id,
    startsOn: period.startsOn,
    endsOn: period.endsOn,
    journals: journals.map((j) => ({
      code: j.code,
      entries: j.entries.toString(),
      debit: toAmount(j.debit),
      credit: toAmount(j.credit),
    })),
    lines: String(lines.length),
    linesSha256: sha256Hex(JSON.stringify(digest)),
  };
}

/** Lets the verifier rebuild the record from the stored rows. */
export const periodLockSerializer: ChainSerializer = {
  type: 'ACCOUNTING_PERIOD_LOCK',
  async payloads(tx, ids) {
    const periods = await tx.accountingPeriod.findMany({ where: { id: { in: [...ids] } } });
    const result = new Map<string, ChainRecord['payload']>();
    for (const p of periods) {
      result.set(
        p.id,
        await lockPayload(tx, p, {
          id: p.id,
          startsOn: toText(p.startsOn),
          endsOn: toText(p.endsOn),
        }),
      );
    }
    return result;
  },
};

/** Final. Earlier months are locked first, so nothing can still slip in underneath. */
export async function lockPeriod(
  deps: ScfDeps,
  id: string,
  version: number,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const c = inDossier(ctx);
  const v = await deps.auditIsca.begin(tx, c);
  const periods = await presentPeriods(tx, c);
  const period = repo.found(periods.find((p) => p.id === id));
  requireOpenable(period);
  const earlier = periods.find((p) => p.startsOn < period.startsOn && p.status !== 'LOCKED');
  if (earlier) {
    throw new AppError('accounting.earlier_period_open', { params: { date: earlier.startsOn } });
  }
  // Waits for an entry being posted in this month, then stops the next one.
  await tx.$executeRaw`
    SELECT 1 FROM accounting_periods WHERE tenant_id = ${c.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  requireEmptyQueue(await findPeriod(tx, c, id));
  const stamp = await deps.auditIsca.append(tx, v, {
    type: 'ACCOUNTING_PERIOD_LOCK',
    id,
    documentNumber: period.startsOn.slice(0, 7),
    payload: await lockPayload(tx, c, period),
  });
  repo.changed(
    await tx.accountingPeriod.updateMany({
      where: { id, dossierId: c.dossierId, version, status: { not: 'LOCKED' } },
      data: {
        status: 'LOCKED',
        lockedAt: stamp.occurredAt,
        lockedById: c.userId,
        chainId: stamp.chainId,
        sequenceNo: stamp.sequenceNo,
        prevHash: stamp.prevHash,
        recordHash: stamp.recordHash,
        version: { increment: 1 },
      },
    }),
  );
  await recordAudit(tx, ctx, {
    action: 'accounting.period.locked',
    entityType: 'AccountingPeriod',
    entityId: id,
    after: { startsOn: period.startsOn, recordHash: stamp.recordHash },
  });
  return strip(await findPeriod(tx, c, id));
}

/**
 * Closes a year whose twelve months are locked and opens the next one with its balances:
 * line by line for the accounts that are matched, one amount for the others, and the result
 * on account 120 or 129.
 */
export async function closeYear(
  id: string,
  version: number,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<z.input<typeof api.accountingPeriods.closeYear.response>> {
  const c = inDossier(ctx);
  await repo.lockCompany(tx, c);
  const years = await repo.findYears(tx, c);
  const year = repo.found(years.find((y) => y.id === id));
  if (year.status !== 'OPEN') throw new AppError('accounting.period_locked');
  const earlier = years.find((y) => y.startsOn < year.startsOn && y.status === 'OPEN');
  const periods = await repo.findPeriods(tx, c);
  const unlocked = periods.find((p) => p.fiscalYearId === id && p.status !== 'LOCKED');
  const blocking = earlier ?? unlocked;
  if (blocking) {
    throw new AppError('accounting.earlier_period_open', { params: { date: blocking.startsOn } });
  }
  const { openingEntryId, result } = await openNextYear(tx, c, year, ctx.now);
  repo.changed(
    await tx.fiscalYear.updateMany({
      where: { id, dossierId: c.dossierId, version },
      data: {
        status: 'CLOSED',
        closedAt: ctx.now,
        closedById: c.userId,
        version: { increment: 1 },
      },
    }),
  );
  await recordAudit(tx, ctx, {
    action: 'accounting.year.closed',
    entityType: 'FiscalYear',
    entityId: id,
    after: { label: year.label, result: toAmount(result), openingEntryId },
  });
  return { openingEntryId, result: toAmount(result) };
}

async function openNextYear(
  tx: TenantTx,
  c: DossierContext,
  year: repo.YearRow,
  now: Date,
): Promise<{ openingEntryId: string | null; result: Decimal }> {
  const accounts = await repo.accountsByCode(tx, c);
  const { balances, result } = await accountBalances(tx, c, {
    from: year.startsOn,
    to: year.endsOn,
  });
  const carried = await queries.linesToCarry(tx, c, year);
  const detailed = new Map<string, Decimal>();
  for (const line of carried) {
    detailed.set(line.account_id, (detailed.get(line.account_id) ?? ZERO).plus(net([line])));
  }
  const lines: (repo.EntryLineInput & { readonly from: queries.LineRow | null })[] = carried.map(
    (l) => ({
      from: l,
      accountId: l.account_id,
      partnerId: l.partner_id,
      label: [l.reference, l.label].filter(Boolean).join(' · ').slice(0, 240),
      debit: l.debit,
      credit: l.credit,
      dueDate: l.due_date,
    }),
  );
  const single = (accountId: string, amount: Decimal) => {
    if (amount.isZero()) return;
    lines.push({
      from: null,
      accountId,
      partnerId: null,
      debit: debitSide(amount),
      credit: creditSide(amount),
      dueDate: null,
    });
  };
  for (const { accountId, code, net: balance } of balances) {
    if (code < '6') single(accountId, balance.minus(detailed.get(accountId) ?? ZERO));
  }
  const resultCode = result.lt(0) ? '129' : '120';
  single(repo.found(accounts.get(resultCode)).id, result.negated());

  const nextStart = nextYearStart(year.startsOn);
  await repo.openYear(tx, c, nextStart);
  if (lines.length === 0) return { openingEntryId: null, result };
  const amounts = lines.map((l) => ({
    debit: net([{ ...l, credit: '0' }]),
    credit: net([{ debit: l.credit, credit: '0' }]),
  }));
  assertBalanced(amounts);
  const period = await repo.openPeriodOn(tx, c, nextStart);
  const journal = repo.found((await repo.findJournals(tx, c)).find((j) => j.kind === 'OPENING'));
  const entry = { journalId: journal.id, periodId: period.id };
  const openingEntryId = await repo.createDraft(
    tx,
    c,
    {
      ...entry,
      date: nextStart,
      reference: year.label,
      label: `À nouveaux de l'exercice ${year.label}`,
      source: 'OPENING',
      sourceId: year.id,
      createdById: c.userId,
    },
    lines,
  );
  await moveMatches(tx, c, openingEntryId, lines);
  await repo.postEntry(tx, c, { id: openingEntryId, ...entry }, now);
  return { openingEntryId, result };
}

/** An invoice of last year already matched with a payment of this one keeps its letters. */
async function moveMatches(
  tx: TenantTx,
  c: repo.Company,
  entryId: string,
  lines: readonly { readonly from: queries.LineRow | null }[],
): Promise<void> {
  const moved = lines.flatMap(({ from }, i) => (from?.group_id ? [{ from, lineNo: i + 1 }] : []));
  if (moved.length === 0) return;
  const created = await tx.journalEntryLine.findMany({
    where: { entryId, dossierId: c.dossierId },
    select: { id: true, lineNo: true },
  });
  const byNumber = new Map(created.map((l) => [l.lineNo, l.id]));
  await tx.lettrageLine.deleteMany({
    where: { dossierId: c.dossierId, entryLineId: { in: moved.map((m) => m.from.id) } },
  });
  await tx.lettrageLine.createMany({
    data: moved.map((m) => ({
      tenantId: c.tenantId,
      dossierId: c.dossierId,
      groupId: repo.found(m.from.group_id),
      entryLineId: repo.found(byNumber.get(m.lineNo)),
    })),
  });
}
