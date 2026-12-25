import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import { sum, toAmount } from '../domain/amounts.js';
import { entryNumber, toText } from '../domain/calendar.js';
import { needsPartner } from '../domain/chart.js';
import { RULES, ruleId } from '../domain/rules.js';
import type { ScfDeps } from '../ports.js';
import type { LineRow } from '../report-queries.js';
import type * as repo from '../repository.js';

export type PartnerRef = { id: string; code: string; name: string };
export type PartnerLookup = (id: string | null) => PartnerRef | null;

/** Names for a page of lines, asked from the partners module in one call. */
export async function partnerLookup(
  deps: ScfDeps,
  tx: TenantTx,
  ids: readonly (string | null)[],
): Promise<PartnerLookup> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length ? await deps.partners.summaries(tx, wanted) : [];
  const byId = new Map(rows.map(({ id, code, name }) => [id, { id, code, name }]));
  return (id) => (id ? (byId.get(id) ?? { id, code: '', name: '' }) : null);
}

export const accountRef = (a: {
  readonly id: string;
  readonly code: string;
  readonly nameFr: string;
  readonly nameAr: string | null;
}) => ({ id: a.id, code: a.code, nameFr: a.nameFr, nameAr: a.nameAr });

type AccountRow = Awaited<ReturnType<typeof repo.findAccount>>;
export const account = (
  row: AccountRow,
  used: ReadonlySet<string>,
): z.input<typeof api.glAccount> => ({
  ...accountRef(row),
  type: row.type,
  isPostable: row.isPostable,
  isReconcilable: row.isReconcilable,
  needsPartner: needsPartner(row.code),
  treasuryAccountId: row.treasuryAccountId,
  archived: row.archivedAt !== null,
  used: used.has(row.id),
  version: row.version,
});

type RuleRow = Awaited<ReturnType<typeof repo.findRule>>;
export const rule = (row: RuleRow): z.input<typeof api.postingRule> => ({
  id: row.id,
  source: row.source,
  eventKey: row.eventKey,
  journalCode: row.journal.code,
  debit: accountRef(row.debitAccount),
  credit: accountRef(row.creditAccount),
  variableSide: RULES.get(ruleId(row.source, row.eventKey))?.variable ?? null,
  version: row.version,
});

export const entrySummary = (
  row: repo.EntrySummaryRow,
): z.input<typeof api.journalEntrySummary> => ({
  id: row.id,
  journalCode: row.journal_code,
  status: row.status,
  number:
    row.entry_no === null ? null : entryNumber(row.journal_code, row.period_start, row.entry_no),
  date: row.entry_date,
  documentDate: row.document_date,
  reference: row.reference,
  label: row.label,
  source: row.source,
  total: row.total,
});

const numberOf = (row: {
  readonly entryNo: bigint | null;
  readonly journal: { readonly code: string };
  readonly period: { readonly startsOn: Date };
}) =>
  row.entryNo === null
    ? null
    : entryNumber(row.journal.code, toText(row.period.startsOn), row.entryNo);

export function entry(
  row: repo.EntryRow,
  partner: PartnerLookup,
): z.input<typeof api.journalEntry> {
  const [reversedBy] = row.journalEntriesAsReverses;
  const lines = row.journalEntryLines.map((l) => ({
    id: l.id,
    lineNo: l.lineNo,
    account: accountRef(l.account),
    partner: partner(l.partnerId),
    label: l.label,
    debit: l.debit.toFixed(4),
    credit: l.credit.toFixed(4),
    dueDate: l.dueDate ? toText(l.dueDate) : null,
    letter: l.lettrageLine?.group.code ?? null,
  }));
  return {
    id: row.id,
    journalId: row.journalId,
    journalCode: row.journal.code,
    status: row.status,
    number: numberOf(row),
    date: toText(row.entryDate),
    documentDate: row.documentDate ? toText(row.documentDate) : null,
    reference: row.reference,
    label: row.label,
    source: row.source,
    sourceId: row.sourceId,
    total: toAmount(sum(lines.map((l) => l.debit))),
    lines,
    reverses: row.reverses ? { id: row.reverses.id, number: numberOf(row.reverses) } : null,
    reversedBy: reversedBy ? { id: reversedBy.id, number: numberOf(reversedBy) } : null,
    periodStatus: row.period.status,
    createdBy: row.createdBy?.fullName ?? null,
    postedAt: row.postedAt?.toISOString() ?? null,
    version: row.version,
  };
}

export const ledgerLine = (row: LineRow, partner: PartnerLookup) => ({
  id: row.id,
  entryId: row.entry_id,
  date: row.entry_date,
  journalCode: row.journal_code,
  number: entryNumber(row.journal_code, row.period_start, row.entry_no),
  reference: row.reference,
  label: row.label,
  partner: partner(row.partner_id),
  debit: row.debit,
  credit: row.credit,
  letter: row.letter,
});
