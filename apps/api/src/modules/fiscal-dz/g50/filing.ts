import type { api, BodyOf } from '@zaki/contracts';
import {
  g50FilingPayload,
  sum,
  toAmount,
  type G50FilingRecord,
  type LegalRuleset,
} from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import { addMonths, fromDbDate, lastDayOf, toDbDate, type MonthStart } from '../domain/dates.js';
import type { Deps } from '../ports.js';
import { rulesetById } from '../rulesets.js';
import { presentDetail, type Detail } from './detail.js';
import {
  firstMonth,
  monthFigures,
  storedTotals,
  type Filing,
  type MonthFigures,
} from './figures.js';

type Body<K extends 'adjust' | 'file' | 'rectify'> = z.output<(typeof api.g50)[K]['body']>;
export type AdjustBody = BodyOf<typeof api.g50.adjust>;

const startOf = (month: string): MonthStart => `${month}-01`;
const refuse = (code: ConstructorParameters<typeof AppError>[0], params?: Record<string, string>) =>
  new AppError(code, params ? { params } : {});

async function load(tx: TenantTx, dossierId: string, month: MonthStart) {
  const [previous, m] = await monthFigures(tx, dossierId, addMonths(month, -1), month);
  if (!previous || !m) throw new Error('monthFigures returned too few months');
  return { m, previous: previous.month < (await firstMonth(tx, dossierId)) ? null : previous };
}

/** A month to come has no figures. */
function reachable(ctx: TenantContext, month: string): MonthStart {
  if (month > ctx.fiscalDate.slice(0, 7)) throw refuse('resource.not_found');
  return startOf(month);
}

export async function detailOf(
  deps: Deps,
  tx: TenantTx,
  ctx: TenantContext,
  month: MonthStart,
): Promise<{ detail: Detail; ruleset: LegalRuleset; m: MonthFigures }> {
  const { tenantId, dossierId } = inDossier(ctx);
  const loaded = await load(tx, dossierId, month);
  const scope = { tenantId, dossierId, now: ctx.now, today: ctx.fiscalDate };
  return { ...(await presentDetail(tx, scope, loaded, deps.probes)), m: loaded.m };
}

export const readMonth = (deps: Deps, ctx: TenantContext, month: string): Promise<Detail> =>
  deps.db.withTenant(ctx, async (tx) => {
    return (await detailOf(deps, tx, ctx, reachable(ctx, month))).detail;
  });

const columns = (t: MonthFigures['totals']) => ({
  turnoverHt: t.turnover,
  turnoverExempt: t.turnoverExempt,
  tvaCollected: t.collected,
  tvaRegularisation: t.regularisation,
  tvaDeductible: t.deductible,
  tvaDeductibleLate: t.deductibleLate,
  creditBroughtForward: t.creditBroughtForward,
  creditCarriedForward: t.creditCarriedForward,
  tvaPayable: t.tvaDue,
  stampDuty: t.stampDuty,
  irgSalaries: t.irg,
  otherPayable: t.other,
  totalPayable: t.toPay,
});

/**
 * The row of the return, created on the first change. The version decides between two people
 * who change it at once: the second one is told to look again.
 */
async function claim(
  tx: TenantTx,
  ctx: TenantContext,
  loaded: { m: MonthFigures; ruleset: LegalRuleset },
  version: number,
): Promise<{ id: string }> {
  const { tenantId, dossierId } = inDossier(ctx);
  const { filing, month, totals } = loaded.m;
  if ((filing?.version ?? 0) !== version) throw refuse('resource.version_conflict');
  if (filing) {
    const { count } = await tx.g50Filing.updateMany({
      where: { id: filing.id, version },
      data: { version: { increment: 1 } },
    });
    if (count === 0) throw refuse('resource.version_conflict');
    return { id: filing.id };
  }
  const { count } = await tx.g50Filing.createMany({
    data: [
      {
        tenantId,
        dossierId,
        period: toDbDate(month),
        rulesetId: loaded.ruleset.id,
        ...columns(totals),
      },
    ],
    skipDuplicates: true,
  });
  if (count === 0) throw refuse('resource.version_conflict');
  return tx.g50Filing.findFirstOrThrow({
    where: { dossierId, period: toDbDate(month), revision: 0 },
    select: { id: true },
  });
}

/** Writes what the return says now, on the row and its lines. */
async function store(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  now: { detail: Detail; ruleset: LegalRuleset; m: MonthFigures },
): Promise<void> {
  const { tenantId, dossierId } = inDossier(ctx);
  await tx.g50Filing.updateMany({
    where: { id },
    data: { ...columns(now.m.totals), rulesetId: now.ruleset.id },
  });
  await tx.g50FilingLine.deleteMany({ where: { filingId: id } });
  await tx.g50FilingLine.createMany({
    data: now.detail.lines.map((l) => ({
      tenantId,
      dossierId,
      filingId: id,
      internalKey: l.key,
      officialCode: l.officialCode,
      labelFr: l.labelFr,
      base: l.base,
      rate: l.rate,
      amount: l.amount,
      entriesCount: l.documents,
    })),
  });
}

const audited = (
  tx: TenantTx,
  ctx: TenantContext,
  action: string,
  id: string,
  after: Prisma.InputJsonValue,
  reason: string | null = null,
) =>
  recordAudit(tx, ctx, {
    action: `fiscal.g50.${action}`,
    entityType: 'g50_filing',
    entityId: id,
    after,
    reason,
  });

/** Runs a change that ends on the return as it then is. */
const changing =
  <B>(
    work: (
      tx: TenantTx,
      ctx: TenantContext,
      now: { detail: Detail; ruleset: LegalRuleset; m: MonthFigures },
      body: B,
    ) => Promise<void>,
  ) =>
  (deps: Deps, ctx: TenantContext, month: string, body: B): Promise<Detail> =>
    deps.db.withTenant(ctx, async (tx) => {
      const start = reachable(ctx, month);
      await work(tx, ctx, await detailOf(deps, tx, ctx, start), body);
      return (await detailOf(deps, tx, ctx, start)).detail;
    });

const mustBe = (detail: Detail, status: Detail['status']) => {
  if (detail.status === status) return;
  throw refuse(detail.status === 'FILED' ? 'fiscal.period_filed' : 'resource.invalid_state');
};

export const adjust = changing(async (tx, ctx, now, body: Body<'adjust'>) => {
  mustBe(now.detail, 'OPEN');
  const { creditBroughtForward, other } = body;
  if (creditBroughtForward !== undefined && !now.m.isFirst) {
    throw refuse('fiscal.credit_not_editable');
  }
  const { id } = await claim(tx, ctx, now, body.version);
  const row = await tx.g50Filing.findFirstOrThrow({ where: { id } });
  const [credit, extra] = [
    toAmount(creditBroughtForward ?? row.creditBroughtForward.toFixed(4)),
    toAmount(other ?? row.otherPayable.toFixed(4)),
  ];
  // The totals of an open return are computed on reading. The row only has to stay coherent.
  await tx.g50Filing.updateMany({
    where: { id },
    data: {
      creditBroughtForward: credit,
      otherPayable: extra,
      totalPayable: row.tvaPayable.plus(row.stampDuty).plus(row.irgSalaries).plus(extra),
    },
  });
  await audited(tx, ctx, 'adjusted', id, { creditBroughtForward: credit, other: extra });
});

export const markReady = changing(async (tx, ctx, now, body: { version: number }) => {
  mustBe(now.detail, 'OPEN');
  const blocking = now.detail.checks.filter((c) => c.severity === 'BLOCKER');
  if (blocking.length > 0) {
    throw refuse('fiscal.checks_blocking', { checks: blocking.map((c) => c.code).join(',') });
  }
  const { id } = await claim(tx, ctx, now, body.version);
  await store(tx, ctx, id, now);
  await tx.g50Filing.updateMany({
    where: { id },
    data: { status: 'READY', preparedById: ctx.identity.userId },
  });
  await audited(tx, ctx, 'ready', id, { toPay: now.detail.toPay });
});

export const reopen = changing(async (tx, ctx, now, body: { version: number }) => {
  mustBe(now.detail, 'READY');
  const { id } = await claim(tx, ctx, now, body.version);
  await tx.g50Filing.updateMany({ where: { id }, data: { status: 'OPEN', preparedById: null } });
  await audited(tx, ctx, 'reopened', id, {});
});

const same = (a: MonthFigures['totals'], b: MonthFigures['totals']) =>
  Object.entries(a).every(([key, value]) => b[key as keyof typeof b] === value);

/** What was filed, read back from the rows. The verifier calls the same function. */
function toRecord(f: Filing, ruleset: LegalRuleset): G50FilingRecord {
  if (!f.filedOn || f.filingReference === null) throw new Error(`Return ${f.id} is not filed`);
  return {
    id: f.id,
    tenantId: f.tenantId,
    dossierId: f.dossierId,
    period: fromDbDate(f.period).slice(0, 7),
    revision: f.revision,
    rectifiesId: f.rectifiesId,
    filedOn: fromDbDate(f.filedOn),
    reference: f.filingReference,
    lines: [...f.g50FilingLines]
      .sort((a, b) => (a.internalKey < b.internalKey ? -1 : 1))
      .map((l) => ({
        key: l.internalKey,
        officialCode: l.officialCode,
        rate: l.rate?.toFixed(4) ?? null,
        base: l.base.toFixed(4),
        amount: l.amount.toFixed(4),
        documents: l.entriesCount,
      })),
    totals: storedTotals(f),
    ruleset,
    userId: f.filedById,
  };
}

/** Records that the customer sent the return on Jibayatic. Final. */
export async function file(
  deps: Deps,
  ctx: TenantContext,
  tx: TenantTx,
  month: string,
  body: Body<'file'>,
): Promise<Detail> {
  const start = reachable(ctx, month);
  // From here no document of this company can be validated, so the figures stand still.
  const v = await deps.chain.begin(tx, inDossier(ctx));
  const now = await detailOf(deps, tx, ctx, start);
  const { filing } = now.m;
  mustBe(now.detail, 'READY');
  if (!filing) throw refuse('resource.invalid_state');
  if (body.filedOn > ctx.fiscalDate || body.filedOn <= lastDayOf(start)) {
    throw new AppError('request.invalid', { fields: [{ path: 'filedOn', code: 'out_of_range' }] });
  }
  if (now.detail.checks.some((c) => c.code === 'PREVIOUS_MONTH_NOT_FILED')) {
    throw refuse('fiscal.previous_month_open', { month: addMonths(start, -1).slice(0, 7) });
  }
  if (!same(storedTotals(filing), now.m.totals)) throw refuse('fiscal.figures_changed');
  const { id } = await claim(tx, ctx, now, body.version);
  await store(tx, ctx, id, now);
  await tx.g50Filing.updateMany({
    where: { id },
    data: {
      filedOn: toDbDate(body.filedOn),
      filingReference: body.reference,
      filedById: ctx.identity.userId,
    },
  });
  const row = await tx.g50Filing.findFirstOrThrow({
    where: { id },
    include: { g50FilingLines: true },
  });
  const stamp = await deps.chain.append(tx, v, {
    type: 'G50_FILING',
    id,
    documentNumber: `G50-${month}${row.revision > 0 ? `-R${row.revision}` : ''}`,
    payload: g50FilingPayload(toRecord(row, now.ruleset)),
  });
  await tx.g50Filing.updateMany({
    where: { id },
    data: {
      status: 'FILED',
      chainId: stamp.chainId,
      sequenceNo: stamp.sequenceNo,
      prevHash: stamp.prevHash,
      recordHash: stamp.recordHash,
    },
  });
  const t = now.m.totals;
  await publishDomainEvent(tx, {
    tenantId: v.tenantId,
    dossierId: v.dossierId,
    type: 'fiscal.g50.filed.v1',
    aggregateType: 'g50_filing',
    aggregateId: id,
    payload: {
      date: body.filedOn,
      number: body.reference,
      label: `G50 ${month}`,
      period: month,
      tvaCollected: t.collected,
      tvaDeductible: toAmount(now.m.computed.totals.deductible.plus(t.deductibleLate)),
      tvaDeductibleCapitalGoods: toAmount(
        sum(
          now.m.groups
            .filter((g) => g.kind === 'TVA_DEDUCTIBLE' && g.isDeductible && g.isCapitalGood)
            .map((g) => g.amount),
        ),
      ),
      tvaRegularisation: t.regularisation,
      creditBroughtForward: t.creditBroughtForward,
      creditCarriedForward: t.creditCarriedForward,
      tvaPayable: t.tvaDue,
      stampDuty: t.stampDuty,
      irgSalaries: t.irg,
      otherPayable: t.other,
      totalPayable: t.toPay,
    },
  });
  await audited(tx, ctx, 'filed', id, { toPay: t.toPay, reference: body.reference });
  return (await detailOf(deps, tx, ctx, start)).detail;
}

/** A filed return never changes. A mistake is corrected by a complete new return. */
export async function rectify(
  deps: Deps,
  ctx: TenantContext,
  tx: TenantTx,
  month: string,
  body: Body<'rectify'>,
): Promise<Detail> {
  const start = reachable(ctx, month);
  const { tenantId, dossierId } = inDossier(ctx);
  const { m } = await detailOf(deps, tx, ctx, start);
  if (m.filing?.status !== 'FILED') throw refuse('resource.invalid_state');
  const { filing } = m;
  const created = await tx.g50Filing.create({
    data: {
      tenantId,
      dossierId,
      period: filing.period,
      revision: filing.revision + 1,
      rectifiesId: filing.id,
      rulesetId: filing.rulesetId,
      ...columns(m.totals),
    },
  });
  await audited(tx, ctx, 'rectification_opened', created.id, { rectifies: filing.id }, body.reason);
  return (await detailOf(deps, tx, ctx, start)).detail;
}

/** Rebuilds the hashed text of filed returns, for the integrity check. */
export const g50Serializer = {
  type: 'G50_FILING' as const,
  async payloads(tx: TenantTx, ids: readonly string[]) {
    const rows = await tx.g50Filing.findMany({
      where: { id: { in: [...ids] }, status: 'FILED' },
      include: { g50FilingLines: true },
    });
    const out = new Map<string, ReturnType<typeof g50FilingPayload>>();
    for (const row of rows) {
      out.set(row.id, g50FilingPayload(toRecord(row, await rulesetById(tx, row.rulesetId))));
    }
    return out;
  },
};
