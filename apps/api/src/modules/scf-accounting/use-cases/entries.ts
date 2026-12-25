import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { D, toAmount } from '../domain/amounts.js';
import { toDate } from '../domain/calendar.js';
import { needsPartner } from '../domain/chart.js';
import { assertBalanced, assertUsable } from '../domain/posting.js';
import type { ScfDeps } from '../ports.js';
import * as repo from '../repository.js';
import * as present from './present.js';

type ListQuery = z.output<typeof api.journalEntries.list.query>;
type EntryInput = z.output<typeof api.journalEntries.create.body>;
const cursorKey = z.strictObject({ date: z.iso.date(), id: z.uuid() });

export function listEntries(deps: ScfDeps, query: ListQuery, ctx: TenantContext) {
  const c = inDossier(ctx);
  const { cursor, limit, ...filter } = query;
  return deps.db.withTenant(ctx, async (tx) => {
    const rows = await repo.listEntries(tx, c, {
      ...filter,
      after: cursor ? decodeCursor(cursorKey, cursor) : undefined,
      limit: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(present.entrySummary),
      nextCursor:
        rows.length > limit && last ? encodeCursor({ date: last.entry_date, id: last.id }) : null,
    };
  });
}

export async function readEntry(deps: ScfDeps, tx: TenantTx, c: repo.Company, id: string) {
  const row = await repo.findEntry(tx, c, id);
  const names = await present.partnerLookup(
    deps,
    tx,
    row.journalEntryLines.map((l) => l.partnerId),
  );
  return present.entry(row, names);
}
export const getEntry = (deps: ScfDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => readEntry(deps, tx, inDossier(ctx), id));

/** Checks what a draft may already be held to. Only posting asks for balance. */
async function prepare(deps: ScfDeps, tx: TenantTx, c: DossierContext, input: EntryInput) {
  const period = await repo.openPeriodOn(tx, c, input.date);
  const journal = (await repo.findJournals(tx, c)).find((j) => j.id === input.journalId);
  const accounts = new Map(
    [...(await repo.accountsByCode(tx, c)).values()].map((account) => [account.id, account]),
  );
  const partnerIds = [...new Set(input.lines.flatMap((l) => (l.partnerId ? [l.partnerId] : [])))];
  const known = new Set(
    (partnerIds.length ? await deps.partners.summaries(tx, partnerIds) : []).map((p) => p.id),
  );
  const lines = input.lines.map((line, i) => {
    const account = accounts.get(line.accountId);
    const unknown = !account
      ? 'accountId'
      : line.partnerId && !known.has(line.partnerId)
        ? 'partnerId'
        : null;
    if (!account || unknown) {
      throw new AppError('request.invalid', {
        fields: [{ path: `lines.${i}.${unknown ?? 'accountId'}`, code: 'unknown' }],
      });
    }
    // Only accounts 40 and 41 keep the name: elsewhere it would split their balance.
    const partnerId = needsPartner(account.code) ? (line.partnerId ?? null) : null;
    assertUsable(account, partnerId);
    return {
      accountId: account.id,
      partnerId,
      label: line.label ?? null,
      debit: toAmount(line.debit ?? '0'),
      credit: toAmount(line.credit ?? '0'),
      dueDate: line.dueDate ?? null,
    };
  });
  return { period, journalId: repo.found(journal).id, lines };
}

export async function createEntry(
  deps: ScfDeps,
  input: EntryInput,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const c = inDossier(ctx);
  const { period, journalId, lines } = await prepare(deps, tx, c, input);
  const id = await repo.createDraft(
    tx,
    c,
    {
      journalId,
      periodId: period.id,
      date: input.date,
      reference: input.reference ?? null,
      label: input.label,
      source: 'MANUAL',
      createdById: c.userId,
    },
    lines,
  );
  return readEntry(deps, tx, c, id);
}

function requireDraft(status: string): void {
  if (status !== 'DRAFT') throw new AppError('accounting.entry_posted');
}

export function updateEntry(
  deps: ScfDeps,
  id: string,
  { version, ...input }: z.output<typeof api.journalEntries.update.body>,
  ctx: TenantContext,
) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    requireDraft((await repo.findEntry(tx, c, id)).status);
    const { period, journalId, lines } = await prepare(deps, tx, c, input);
    repo.changed(
      await tx.journalEntry.updateMany({
        where: { id, dossierId: c.dossierId, status: 'DRAFT', version },
        data: {
          journalId,
          periodId: period.id,
          entryDate: toDate(input.date),
          reference: input.reference ?? null,
          label: input.label,
          version: { increment: 1 },
        },
      }),
    );
    await tx.journalEntryLine.deleteMany({ where: { entryId: id, dossierId: c.dossierId } });
    await repo.insertLines(tx, c, id, lines);
    return readEntry(deps, tx, c, id);
  });
}

export function removeEntry(deps: ScfDeps, id: string, ctx: TenantContext): Promise<null> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const entry = await repo.findEntry(tx, c, id);
    requireDraft(entry.status);
    repo.changed(
      await tx.journalEntry.deleteMany({ where: { id, dossierId: c.dossierId, status: 'DRAFT' } }),
    );
    await recordAudit(tx, ctx, {
      action: 'accounting.draft.deleted',
      entityType: 'JournalEntry',
      entityId: id,
      before: { label: entry.label, lines: entry.journalEntryLines.length },
    });
    return null;
  });
}

export async function postDraft(
  deps: ScfDeps,
  id: string,
  version: number,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const c = inDossier(ctx);
  const entry = await repo.findEntry(tx, c, id);
  requireDraft(entry.status);
  if (entry.version !== version) throw new AppError('resource.version_conflict');
  await repo.openPeriodOn(tx, c, entry.entryDate.toISOString().slice(0, 10));
  // An account may have been archived since the draft was saved.
  for (const line of entry.journalEntryLines) assertUsable(line.account, line.partnerId);
  assertBalanced(
    entry.journalEntryLines.map((l) => ({
      debit: D(l.debit.toFixed(4)),
      credit: D(l.credit.toFixed(4)),
    })),
  );
  await repo.postEntry(tx, c, entry, ctx.now);
  const posted = await readEntry(deps, tx, c, id);
  await recordAudit(tx, ctx, {
    action: 'accounting.entry.posted',
    entityType: 'JournalEntry',
    entityId: id,
    after: { number: posted.number, total: posted.total },
  });
  return posted;
}

export async function reverseEntry(
  deps: ScfDeps,
  id: string,
  { date, reason }: z.output<typeof api.journalEntries.reverse.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const c = inDossier(ctx);
  const entry = await repo.findEntry(tx, c, id);
  const reversible =
    entry.status === 'POSTED' &&
    entry.source !== 'OPENING' &&
    entry.journalEntriesAsReverses.length === 0;
  if (!reversible) throw new AppError('accounting.not_reversible');
  const period = await repo.openPeriodOn(tx, c, date);
  const original = await readEntry(deps, tx, c, id);
  const reversal = await repo.createDraft(
    tx,
    c,
    {
      journalId: entry.journalId,
      periodId: period.id,
      date,
      reference: entry.reference,
      label: `Contrepassation ${original.number ?? ''} : ${reason}`,
      source: 'MANUAL',
      reversesId: id,
      createdById: c.userId,
    },
    original.lines.map((l) => ({
      accountId: l.account.id,
      partnerId: l.partner?.id ?? null,
      debit: l.credit,
      credit: l.debit,
      dueDate: l.dueDate,
    })),
  );
  await repo.postEntry(
    tx,
    c,
    { id: reversal, journalId: entry.journalId, periodId: period.id },
    ctx.now,
  );
  await recordAudit(tx, ctx, {
    action: 'accounting.entry.reversed',
    entityType: 'JournalEntry',
    entityId: id,
    reason,
    after: { reversalId: reversal },
  });
  return readEntry(deps, tx, c, reversal);
}

export function searchPartners(deps: ScfDeps, q: string, ctx: TenantContext) {
  return deps.db.withTenant(ctx, async (tx) => {
    const ids = await deps.partners.search(tx, q, 20);
    const names = await present.partnerLookup(deps, tx, ids);
    return { items: ids.map(names).filter((p) => p !== null) };
  });
}
