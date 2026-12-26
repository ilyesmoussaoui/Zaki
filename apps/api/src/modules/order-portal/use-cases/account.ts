import type { portal } from '@zaki/contracts';
import { z } from 'zod';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  type PortalContext,
} from '../../../platform/kernel/index.js';
import { D, ZERO } from '../../catalog-colisage/index.js';
import type { DeskInvoice } from '../../sales-wholesale/index.js';
import type { OrderPortalDeps } from '../ports.js';
import { companyOf } from './catalogue.js';

type Invoice = z.input<typeof portal.portalInvoice>;
const cursorShape = z.tuple([z.iso.date(), z.uuid()]);

export const summary = (deps: OrderPortalDeps, ctx: PortalContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { exposure, overdue, open } = await deps.desk.account(
      tx,
      companyOf(ctx),
      ctx.identity.clientId,
    );
    return {
      asOf: ctx.fiscalDate,
      totalDue: D(exposure.balance).plus(D(exposure.uninvoiced)).toFixed(4),
      invoiced: exposure.balance,
      uninvoiced: exposure.uninvoiced,
      overdue,
      checks: exposure.checks,
      credit:
        exposure.limit !== null && exposure.available !== null
          ? { limit: exposure.limit, available: exposure.available }
          : null,
      open: open.map((item) => ({
        invoiceId: item.salesDocumentId,
        reference: item.reference,
        date: item.date,
        dueDate: item.dueDate,
        daysOverdue: item.daysOverdue,
        amount: item.amount,
        left: item.remaining,
      })),
    };
  });

function stateOf(invoice: DeskInvoice, today: string): Invoice['state'] {
  if (invoice.isCancelled) return 'CANCELLED';
  const left = D(invoice.left);
  if (left.lte(ZERO)) return 'PAID';
  if (invoice.dueDate !== null && invoice.dueDate < today) return 'OVERDUE';
  return left.lt(D(invoice.amount)) ? 'PARTIAL' : 'UNPAID';
}

export const invoices = (
  deps: OrderPortalDeps,
  { cursor, limit }: { readonly cursor?: string | undefined; readonly limit: number },
  ctx: PortalContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { items, hasMore } = await deps.desk.invoices(tx, companyOf(ctx), ctx.identity.clientId, {
      after: cursor === undefined ? undefined : decodeCursor(cursorShape, cursor),
      limit,
    });
    const last = items.at(-1);
    return {
      items: items.map((invoice) => ({
        id: invoice.id,
        kind: invoice.type,
        number: invoice.number,
        date: invoice.date,
        dueDate: invoice.dueDate,
        amount: invoice.amount,
        left: invoice.left,
        state: stateOf(invoice, ctx.fiscalDate),
      })),
      nextCursor: last && hasMore ? encodeCursor([last.date, last.id]) : null,
    };
  });

export async function invoiceFile(
  deps: OrderPortalDeps,
  id: string,
  locale: portal.PortalLocale,
  ctx: PortalContext,
) {
  const d = companyOf(ctx);
  const isTheirs = await deps.db.withTenant(ctx, (tx) =>
    deps.desk.hasInvoice(tx, d, ctx.identity.clientId, id),
  );
  if (!isTheirs) throw new AppError('resource.not_found');
  return deps.invoiceCopy(d, id, locale);
}

export const statement = (
  deps: OrderPortalDeps,
  period: { from: string; to: string },
  ctx: PortalContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const {
      clientId: _own,
      lines,
      ...figures
    } = await deps.desk.statement(tx, companyOf(ctx), ctx.identity.clientId, period);
    return {
      ...figures,
      // The label is written by the office for itself.
      lines: lines.map(({ date, dueDate, kind, reference, debit, credit, balance }) => ({
        date,
        dueDate,
        kind,
        reference,
        debit,
        credit,
        balance,
      })),
    };
  });
