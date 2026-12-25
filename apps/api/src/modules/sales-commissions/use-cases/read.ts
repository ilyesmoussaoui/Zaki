import { sum, toAmount } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import { inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { lastDay, type Month } from '../domain/month.js';
import { notFound } from '../failures.js';
import type { CommissionDeps } from '../ports.js';
import {
  openDetail,
  openRow,
  readMonth,
  validatedDetail,
  validatedRow,
  type DetailView,
} from './months.js';

export async function showMonth(
  deps: CommissionDeps,
  tx: TenantTx,
  request: TenantContext,
  month: Month,
) {
  const ctx = inDossier(request);
  const book = await readMonth(deps, tx, ctx, month);
  const items = [
    ...book.open.map(openRow),
    ...book.validated.map((s) => validatedRow(s, book.undone)),
  ].sort((a, b) => a.rep.fullName.localeCompare(b.rep.fullName, 'fr'));
  const total = (key: 'collected' | 'total' | 'payable' | 'waiting') =>
    toAmount(sum(items.map((i) => i[key])));
  return {
    canValidate: lastDay(month) < ctx.fiscalDate,
    items,
    totals: {
      collected: total('collected'),
      total: total('total'),
      payable: total('payable'),
      waiting: total('waiting'),
    },
  };
}

async function details(
  deps: CommissionDeps,
  tx: TenantTx,
  request: TenantContext,
  month: Month,
  salesRepId: string,
): Promise<DetailView[]> {
  const ctx = inDossier(request);
  const book = await readMonth(deps, tx, ctx, month, { salesRepId });
  const list: DetailView[] = [];
  for (const s of book.validated) list.push(await validatedDetail(deps, tx, ctx, book, s));
  for (const o of book.open) list.push(await openDetail(deps, tx, ctx, book, o));
  return list;
}

export async function showDetail(
  deps: CommissionDeps,
  tx: TenantTx,
  request: TenantContext,
  { month, salesRepId, planId }: { month: Month; salesRepId: string; planId: string },
): Promise<DetailView> {
  const list = await details(deps, tx, request, month, salesRepId);
  const found = list.find((d) => d.plan.id === planId);
  if (!found) throw notFound();
  return found;
}

/** A plan on the margin would tell a rep what the goods cost, so only the result is shown. */
const withoutMargin = (d: DetailView): DetailView =>
  d.basis !== 'COLLECTED_MARGIN'
    ? d
    : { ...d, base: null, ladders: [], lines: d.lines.map((l) => ({ ...l, base: null })) };

export async function showMine(
  deps: CommissionDeps,
  tx: TenantTx,
  request: TenantContext,
  month: Month,
): Promise<{ items: DetailView[] }> {
  const { dossierId } = inDossier(request);
  const reps = await tx.salesRep.findMany({
    where: { dossierId, userId: request.identity.userId },
    select: { id: true },
  });
  const items: DetailView[] = [];
  for (const { id } of reps) items.push(...(await details(deps, tx, request, month, id)));
  return { items: items.map(withoutMargin) };
}
