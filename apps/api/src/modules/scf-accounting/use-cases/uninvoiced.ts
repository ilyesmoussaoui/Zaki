import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { creditSide, D, debitSide, sum, toAmount, ZERO, type Decimal } from '../domain/amounts.js';
import { dayAfter, entryNumber } from '../domain/calendar.js';
import { buildLines } from '../domain/posting.js';
import type { ScfDeps, UninvoicedSale } from '../ports.js';
import * as repo from '../repository.js';

type Proposal = z.input<typeof api.uninvoicedSales.get.response>;
interface OpenLine {
  readonly accountId: string;
  readonly partnerId: string | null;
  readonly amount: Decimal;
}

/**
 * Goods delivered at the end of a month and not invoiced yet: their cost is posted, their income
 * is not. The accountant accepts an entry on 418 that the first day of the next month undoes, so
 * the invoice that comes later is the only one that counts.
 *
 * The proposal is what is due minus what was accepted for the same month already. A BL that
 * arrives late from a van therefore adds its own amount and nothing twice.
 */
export function getUninvoiced(
  deps: ScfDeps,
  periodId: string,
  ctx: TenantContext,
): Promise<Proposal> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => (await propose(deps, tx, c, periodId)).view);
}

export async function acceptUninvoiced(
  deps: ScfDeps,
  periodId: string,
  seen: z.output<typeof api.uninvoicedSales.accept.body>,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Proposal> {
  const c = inDossier(ctx);
  await repo.lockCompany(tx, c);
  const { view, lines, period, book } = await propose(deps, tx, c, periodId);
  // Someone invoiced or accepted meanwhile: the accountant must see the new figures first.
  if (lines.length === 0 || !D(seen.toPost).eq(D(view.toPost))) {
    throw new AppError('resource.version_conflict');
  }
  await repo.openPeriodOn(tx, c, period.endsOn);
  const firstDay = dayAfter(period.endsOn);
  const next = await repo.placeOperation(tx, c, firstDay);
  // Undone any later, the income would count twice in the month that is skipped.
  if (next.date !== firstDay) {
    throw new AppError('accounting.period_closed', { params: { date: firstDay } });
  }
  const journalId = repo.found(book.journals.get('OD'));
  const write = async (
    place: { readonly periodId: string; readonly date: string },
    label: string,
    link: { readonly sourceId: string } | { readonly reversesId: string },
    sign: 1 | -1,
  ) => {
    const id = await repo.createDraft(
      tx,
      c,
      {
        journalId,
        ...place,
        reference: period.endsOn.slice(0, 7),
        label,
        source: 'MANUAL',
        ...link,
        createdById: c.userId,
      },
      lines.map(({ accountId, partnerId, amount }) => ({
        accountId,
        partnerId,
        debit: debitSide(amount.times(sign)),
        credit: creditSide(amount.times(sign)),
        dueDate: null,
      })),
    );
    await repo.postEntry(tx, c, { id, journalId, periodId: place.periodId }, ctx.now);
    return id;
  };
  const day = period.endsOn.split('-').reverse().join('/');
  const entryId = await write(
    { periodId: period.id, date: period.endsOn },
    `Factures à établir au ${day}`,
    { sourceId: period.id },
    1,
  );
  const reversalId = await write(
    { periodId: next.period.id, date: firstDay },
    `Extourne des factures à établir au ${day}`,
    { reversesId: entryId },
    -1,
  );
  await recordAudit(tx, ctx, {
    action: 'accounting.uninvoiced_sales.accepted',
    entityType: 'AccountingPeriod',
    entityId: periodId,
    after: { entryId, reversalId, amount: view.toPost },
  });
  return (await propose(deps, tx, c, periodId)).view;
}

async function propose(deps: ScfDeps, tx: TenantTx, c: DossierContext, periodId: string) {
  const periods = await repo.findPeriods(tx, c);
  const period = repo.found(periods.find((p) => p.id === periodId));
  const book = await repo.loadBook(tx, c);
  // Deliveries older than the books belong to the opening entry of the accountant.
  const from = periods[0]?.startsOn ?? period.startsOn;
  const isOver = period.endsOn <= c.fiscalDate;
  const sales = isOver
    ? ((await deps.uninvoicedSales?.(tx, c, { from, to: period.endsOn })) ?? [])
    : [];
  const accepted = await tx.journalEntry.findMany({
    where: { dossierId: c.dossierId, status: 'POSTED', source: 'MANUAL', sourceId: periodId },
    include: { journalEntryLines: true, journal: { select: { code: true } } },
    orderBy: { entryNo: 'asc' },
  });
  const posted = accepted.flatMap((entry) =>
    entry.journalEntryLines.map((line) => ({
      accountId: line.accountId,
      partnerId: line.partnerId,
      amount: D(line.debit.toFixed(4)).minus(D(line.credit.toFixed(4))),
    })),
  );
  const clients = [...Map.groupBy(sales, (sale) => sale.partnerId).values()];
  const due = clients.flatMap((own) => linesOf(own, book));
  const lines = merge([...due, ...posted.map((l) => ({ ...l, amount: l.amount.negated() }))]);
  const view: Proposal = {
    asOf: period.endsOn,
    state:
      lines.length > 0
        ? accepted.length > 0
          ? 'CHANGED'
          : 'PROPOSED'
        : accepted.length > 0
          ? 'ACCEPTED'
          : 'NONE',
    clients: clients
      .map((own) => ({
        id: own[0]?.partnerId ?? '',
        name: own[0]?.partnerName ?? '',
        deliveries: own.map(({ id, number, date }) => ({ id, number, date })),
        ...figures(own),
      }))
      .sort((a, b) => D(b.ttc).comparedTo(D(a.ttc))),
    total: figures(sales),
    toPost: toAmount(sum(lines.filter((l) => l.partnerId !== null).map((l) => l.amount))),
    entries: accepted.map((entry) => ({
      id: entry.id,
      number: entryNumber(entry.journal.code, period.startsOn, repo.found(entry.entryNo)),
    })),
  };
  return { view, lines, period, book };
}

function linesOf(own: readonly UninvoicedSale[], book: repo.Book): OpenLine[] {
  const total = (pick: (sale: UninvoicedSale) => string) => sum(own.map((s) => D(pick(s))));
  const [first] = own;
  if (!first) return [];
  const plan = {
    journal: 'OD',
    partner: { id: first.partnerId, name: first.partnerName },
    dueDate: null,
    components: [
      { key: 'TO_INVOICE_GOODS', amount: total((s) => s.goodsHt) },
      { key: 'TO_INVOICE_SERVICES', amount: total((s) => s.servicesHt) },
      { key: 'TO_INVOICE_TVA', amount: total((s) => s.tva) },
    ].filter(({ amount }) => !amount.isZero()),
  } as const;
  return buildLines('SALES_DOCUMENT', plan, {
    ...book,
    treasury: () => {
      throw new Error('A sale to invoice moves no money');
    },
  }).map(({ account, partnerId, debit, credit }) => ({
    accountId: account.id,
    partnerId,
    amount: debit.minus(credit),
  }));
}

/** One line for each account and client. What cancels out disappears. */
function merge(lines: readonly OpenLine[]): OpenLine[] {
  const totals = new Map<string, OpenLine>();
  for (const line of lines) {
    const key = `${line.accountId}:${line.partnerId}`;
    const amount = (totals.get(key)?.amount ?? ZERO).plus(line.amount);
    totals.set(key, { ...line, amount });
  }
  return [...totals.values()].filter(({ amount }) => !amount.isZero());
}

function figures(sales: readonly UninvoicedSale[]) {
  const ht = sum(sales.flatMap((s) => [D(s.goodsHt), D(s.servicesHt)]));
  const tva = sum(sales.map((s) => D(s.tva)));
  return { ht: toAmount(ht), tva: toAmount(tva), ttc: toAmount(ht.plus(tva)) };
}
