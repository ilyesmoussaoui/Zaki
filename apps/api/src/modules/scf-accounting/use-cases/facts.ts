import { EVENTS, isOpen, type api, type EventPayload } from '@zaki/contracts';
import { z } from 'zod';
import { Prisma, recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type DomainEvent,
  type EventHandler,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { toAmount } from '../domain/amounts.js';
import { toDate, toText } from '../domain/calendar.js';
import { TREASURY_PARENTS } from '../domain/chart.js';
import {
  isPostedEvent,
  planOf,
  POSTED_EVENTS,
  sourceOf,
  type PostedEvent,
  type PostingPlan,
  type TreasuryAccountRef,
} from '../domain/facts.js';
import { buildLines, type LedgerAccount } from '../domain/posting.js';
import type { ScfDeps } from '../ports.js';
import * as repo from '../repository.js';
import { accountRef } from './present.js';
import { AUTO_POSTING } from './setup.js';

const BATCH = 200;

/**
 * Keeps what the other modules announce, then posts it when the company wants that. A fact is
 * kept even while accounting is switched off: switching it on later finds the whole year. A
 * fact that cannot be posted waits for the accountant, and the sale it came from is not touched.
 */
export const eventHandlers = (deps: ScfDeps): EventHandler[] =>
  POSTED_EVENTS.map((type) => ({
    name: `scf-accounting.record.${type}`,
    type,
    handle: (event, tx) => recordFact(deps, event, tx),
  }));

async function recordFact(deps: ScfDeps, event: DomainEvent, tx: TenantTx): Promise<void> {
  const { tenantId, dossierId, type } = event;
  if (!dossierId || !isPostedEvent(type)) throw new Error(`${type} cannot be posted`);
  const payload = EVENTS[type].parse(event.payload);
  if (hasNoEffect(type, payload)) return;
  const c = { tenantId, dossierId };
  await tx.accountingFact.createMany({
    data: {
      ...c,
      id: event.id,
      source: sourceOf(type),
      sourceId: event.aggregateId,
      eventType: type,
      factDate: toDate(payload.date),
      reference: payload.number?.slice(0, 120) ?? null,
      label: payload.label.slice(0, 240),
      payload: payload as Prisma.InputJsonValue,
    },
    skipDuplicates: true,
  });
  const now = (deps.clock ?? (() => new Date()))();
  const snapshot = await deps.snapshots.current(tenantId, now);
  if (!isOpen(AUTO_POSTING, snapshot) || !(await repo.isReady(tx, c))) return;
  const fact = await lockFacts(tx, c, { ids: [event.id], limit: 1 });
  await postFacts(tx, c, fact, now, null);
}

/** A transfer between depots, for example, changes no account. */
function hasNoEffect(type: PostedEvent, payload: EventPayload<PostedEvent>): boolean {
  try {
    return planOf(type, payload as never).components.length === 0;
  } catch (error) {
    if (error instanceof AppError) return false;
    throw error;
  }
}

interface FactRow {
  readonly id: string;
  readonly source: ReturnType<typeof sourceOf>;
  readonly source_id: string;
  readonly event_type: string;
  readonly fact_date: string;
  readonly reference: string | null;
  readonly label: string;
  readonly payload: unknown;
}
const factColumns = Prisma.sql`
  f.id, f.source::text AS source, f.source_id, f.event_type, f.fact_date::text AS fact_date,
  f.reference, f.label, f.payload`;

/** Skips the rows another worker is posting. */
const lockFacts = (
  tx: TenantTx,
  c: repo.Company,
  f: { readonly ids?: readonly string[] | undefined; readonly limit: number },
): Promise<FactRow[]> => tx.$queryRaw`
  SELECT ${factColumns} FROM accounting_facts f
   WHERE f.tenant_id = ${c.tenantId}::uuid AND f.dossier_id = ${c.dossierId}::uuid
     AND ${f.ids ? Prisma.sql`f.id = ANY(${f.ids}::uuid[]) AND f.status IN ('PENDING', 'FAILED')` : Prisma.sql`f.status = 'PENDING'`}
   ORDER BY f.fact_date, f.id LIMIT ${f.limit} FOR NO KEY UPDATE SKIP LOCKED`;

const readPlan = (fact: FactRow): PostingPlan => {
  if (!isPostedEvent(fact.event_type)) throw new Error(`Unknown event ${fact.event_type}`);
  return planOf(fact.event_type, EVENTS[fact.event_type].parse(fact.payload) as never);
};

async function postFacts(
  tx: TenantTx,
  c: repo.Company,
  facts: readonly FactRow[],
  now: Date,
  userId: string | null,
): Promise<{ posted: number; failed: number }> {
  const book = await repo.loadBook(tx, c);
  let failed = 0;
  for (const fact of facts) {
    try {
      const entryId = await postFact(tx, c, fact, book, now, userId);
      await tx.accountingFact.updateMany({
        where: { id: fact.id, dossierId: c.dossierId },
        data: {
          status: 'POSTED',
          entryId,
          settledAt: now,
          problemCode: null,
          problemParams: Prisma.DbNull,
        },
      });
    } catch (error) {
      // Everything that can be refused is refused before the first write of the entry.
      if (!(error instanceof AppError)) throw error;
      failed += 1;
      await tx.accountingFact.updateMany({
        where: { id: fact.id, dossierId: c.dossierId },
        data: {
          status: 'FAILED',
          problemCode: error.code,
          problemParams: { ...error.details.params },
        },
      });
    }
  }
  return { posted: facts.length - failed, failed };
}

async function postFact(
  tx: TenantTx,
  c: repo.Company,
  fact: FactRow,
  book: repo.Book,
  now: Date,
  userId: string | null,
): Promise<string> {
  const plan = readPlan(fact);
  for (const { treasury } of plan.components) {
    if (treasury && !book.treasury.has(treasury.id)) {
      book.treasury.set(treasury.id, await treasuryAccount(tx, c, treasury));
    }
  }
  const lines = buildLines(fact.source, plan, {
    ...book,
    treasury: (ref) => repo.found(book.treasury.get(ref.id)),
  });
  const { period, date, documentDate } = await repo.placeOperation(tx, c, fact.fact_date);
  const entry = {
    journalId: repo.found(book.journals.get(plan.journal)),
    periodId: period.id,
  };
  const id = await repo.createDraft(
    tx,
    c,
    {
      ...entry,
      date,
      documentDate,
      reference: fact.reference,
      label: fact.label,
      source: fact.source,
      sourceId: fact.source_id,
      createdById: userId,
    },
    lines.map((l) => ({
      accountId: l.account.id,
      partnerId: l.partnerId,
      debit: toAmount(l.debit),
      credit: toAmount(l.credit),
      dueDate: l.dueDate,
    })),
  );
  await repo.postEntry(tx, c, { id, ...entry }, now);
  return id;
}

/** `531001`, `531002`: one account for each cashbox, so each can be compared with its cash. */
async function treasuryAccount(
  tx: TenantTx,
  c: repo.Company,
  ref: TreasuryAccountRef,
): Promise<LedgerAccount> {
  await repo.lockCompany(tx, c);
  const existing = await tx.glAccount.findFirst({
    where: { dossierId: c.dossierId, treasuryAccountId: ref.id },
  });
  if (existing) return existing;
  const parent = TREASURY_PARENTS[ref.kind];
  if (!parent) throw new AppError('accounting.account_not_usable', { params: { code: ref.kind } });
  const codes = new Set((await repo.accountsByCode(tx, c)).keys());
  let no = 1;
  while (codes.has(`${parent}${String(no).padStart(3, '0')}`)) no += 1;
  return repo.createAccount(tx, c, {
    code: `${parent}${String(no).padStart(3, '0')}`,
    nameFr: ref.name,
    nameAr: null,
    isReconcilable: false,
    treasuryAccountId: ref.id,
  });
}

// What the accountant does with the queue ----------------------------------------------

type Row = Prisma.AccountingFactGetPayload<object>;
const presentFact = (row: Row): z.input<typeof api.accountingFact> => ({
  id: row.id,
  source: row.source,
  sourceId: row.sourceId,
  date: toText(row.factDate),
  reference: row.reference,
  label: row.label,
  status: row.status,
  problem: row.problemCode
    ? {
        code: row.problemCode,
        params: (row.problemParams ?? {}) as Record<string, string | number | null>,
      }
    : null,
  reason: row.reason,
  entryId: row.entryId,
});
const VIEWS = {
  waiting: ['PENDING', 'FAILED'],
  failed: ['FAILED'],
  skipped: ['SKIPPED'],
} as const;
const cursorKey = z.strictObject({ date: z.iso.date(), id: z.uuid() });

const countFacts = (tx: TenantTx, c: repo.Company, status: 'PENDING' | 'FAILED') =>
  tx.accountingFact.count({ where: { dossierId: c.dossierId, status } });

export function listFacts(
  deps: ScfDeps,
  query: z.output<typeof api.accountingFacts.list.query>,
  ctx: TenantContext,
) {
  const c = inDossier(ctx);
  const after = query.cursor ? decodeCursor(cursorKey, query.cursor) : null;
  return deps.db.withTenant(ctx, async (tx) => {
    const rows = await tx.accountingFact.findMany({
      where: {
        dossierId: c.dossierId,
        status: { in: [...VIEWS[query.view]] },
        ...(query.source ? { source: query.source } : {}),
        AND: [
          query.q
            ? {
                OR: [
                  { label: { contains: query.q, mode: 'insensitive' } },
                  { reference: { contains: query.q, mode: 'insensitive' } },
                ],
              }
            : {},
          after
            ? {
                OR: [
                  { factDate: { gt: toDate(after.date) } },
                  { factDate: toDate(after.date), id: { gt: after.id } },
                ],
              }
            : {},
        ],
      },
      orderBy: [{ factDate: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(presentFact),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor({ date: toText(last.factDate), id: last.id })
          : null,
      pending: await countFacts(tx, c, 'PENDING'),
      failed: await countFacts(tx, c, 'FAILED'),
    };
  });
}

/** Shows the entry without writing it. A cashbox that has no account yet shows its heading. */
export function previewFact(deps: ScfDeps, id: string, ctx: TenantContext) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const [fact] = await tx.$queryRaw<FactRow[]>`
      SELECT ${factColumns} FROM accounting_facts f
       WHERE f.tenant_id = ${c.tenantId}::uuid AND f.dossier_id = ${c.dossierId}::uuid AND f.id = ${id}::uuid`;
    const row = repo.found(fact);
    const book = await repo.loadBook(tx, c);
    const plan = readPlan(row);
    const lines = buildLines(row.source, plan, {
      ...book,
      treasury: (ref) => {
        const known = book.treasury.get(ref.id);
        if (known) return known;
        const heading = repo.found(book.byCode.get(TREASURY_PARENTS[ref.kind] ?? ''));
        return { ...heading, nameFr: ref.name, nameAr: null, isPostable: true };
      },
    });
    return {
      journalCode: plan.journal,
      date: row.fact_date,
      lines: lines.map((l) => ({
        account: accountRef(l.account),
        partnerName: l.partnerId ? (plan.partner?.name ?? null) : null,
        debit: toAmount(l.debit),
        credit: toAmount(l.credit),
      })),
    };
  });
}

export function postBatch(
  deps: ScfDeps,
  { ids }: z.output<typeof api.accountingFacts.post.body>,
  ctx: TenantContext,
) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    if (!(await repo.isReady(tx, c))) {
      throw new AppError('accounting.period_missing', { params: { date: ctx.fiscalDate } });
    }
    const facts = await lockFacts(tx, c, { ids, limit: BATCH });
    const outcome = await postFacts(tx, c, facts, ctx.now, c.userId);
    if (facts.length > 0) {
      await recordAudit(tx, ctx, {
        action: 'accounting.facts.posted',
        entityType: 'AccountingFact',
        after: outcome,
      });
    }
    return { ...outcome, remaining: await countFacts(tx, c, 'PENDING') };
  });
}

export function skipFact(deps: ScfDeps, id: string, reason: string, ctx: TenantContext) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const where = { id, dossierId: c.dossierId };
    repo.found(await tx.accountingFact.findFirst({ where }));
    repo.changed(
      await tx.accountingFact.updateMany({
        where: { ...where, status: { in: ['PENDING', 'FAILED'] } },
        data: { status: 'SKIPPED', reason, settledAt: ctx.now },
      }),
    );
    await recordAudit(tx, ctx, {
      action: 'accounting.fact.skipped',
      entityType: 'AccountingFact',
      entityId: id,
      reason,
    });
    return presentFact(repo.found(await tx.accountingFact.findFirst({ where })));
  });
}
