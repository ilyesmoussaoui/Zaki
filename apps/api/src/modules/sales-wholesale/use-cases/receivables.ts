import type { TenantTx } from '../../../platform/database/index.js';
import {
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { z } from 'zod';
import { age, agingView, type Aging, type Partners } from '../../partners/index.js';
import { daysBetween } from '../domain/calendar.js';
import { exposureView } from '../domain/credit.js';
import { invalidField } from '../domain/errors.js';
import { D, sum, text4, ZERO, type Money } from '../domain/money.js';
import { requireClient, termsOf } from '../repository/clients.js';
import { uninvoicedOn } from './uninvoiced.js';

const overdueOf = (a: Aging): Money => sum([a.d0to30, a.d31to60, a.d61to90, a.over90]);
const cursorShape = z.tuple([z.string(), z.string(), z.uuid()]);
const debtView = (aging: Aging, uninvoiced: Money) => {
  const view = agingView(aging);
  return {
    ...view,
    uninvoicedDeliveries: text4(uninvoiced),
    totalDue: text4(D(view.total).plus(uninvoiced)),
  };
};

export function receivableUseCases({ partners }: { readonly partners: Partners }) {
  const { ledger } = partners;
  const debtOf = (partnerId: string) => ({ partnerId, side: 'CUSTOMER' }) as const;

  return {
    async exposure(tx: TenantTx, ctx: TenantContext, id: string) {
      const d = inDossier(ctx);
      const client = await requireClient(tx, d.dossierId, id);
      const b = await ledger.balance(tx, d, debtOf(id));
      return exposureView(
        {
          balance: D(b.balance),
          uninvoiced: D(b.uninvoicedDeliveries),
          checks: D(b.checksInPortfolio),
        },
        termsOf(client.account),
      );
    },

    async statement(
      tx: TenantTx,
      ctx: TenantContext,
      id: string,
      period: { from: string; to: string },
    ) {
      const d = inDossier(ctx);
      if (period.to < period.from) throw invalidField('to', 'before_start');
      await requireClient(tx, d.dossierId, id);
      const { opening, entries } = await ledger.statement(tx, d, { ...debtOf(id), ...period });
      let balance = D(opening);
      const lines = entries.map((entry) => {
        const amount = D(entry.amount);
        const isDebit = amount.gt(ZERO);
        balance = balance.plus(amount);
        return {
          id: entry.id,
          date: entry.date,
          dueDate: entry.dueDate,
          kind: entry.kind,
          reference: entry.reference,
          label: entry.label,
          // Money received with a BL names it, but the line is a receipt.
          salesDocumentId: entry.kind === 'PAYMENT' ? null : entry.salesDocumentId,
          paymentId: entry.paymentId,
          debit: text4(isDebit ? amount : ZERO),
          credit: text4(isDebit ? ZERO : amount.negated()),
          balance: text4(balance),
        };
      });
      const uninvoiced = await uninvoicedOn(tx, d, ledger, id, period.to);
      return {
        clientId: id,
        ...period,
        openingBalance: opening,
        totalDebit: text4(sum(lines.map((line) => D(line.debit)))),
        totalCredit: text4(sum(lines.map((line) => D(line.credit)))),
        closingBalance: text4(balance),
        uninvoicedDeliveries: text4(uninvoiced),
        totalDue: text4(balance.plus(uninvoiced)),
        lines,
      };
    },

    async clientAging(tx: TenantTx, ctx: TenantContext, id: string) {
      const d = inDossier(ctx);
      await requireClient(tx, d.dossierId, id);
      const open = await ledger.openItems(tx, d, debtOf(id));
      return { asOf: d.fiscalDate, buckets: agingView(age(open, d.fiscalDate)) };
    },

    async openItems(tx: TenantTx, ctx: TenantContext, id: string) {
      const d = inDossier(ctx);
      await requireClient(tx, d.dossierId, id);
      const debts = (await ledger.openItems(tx, d, debtOf(id))).filter((item) =>
        D(item.remaining).gt(ZERO),
      );
      return {
        items: debts.map((item) => ({
          entryId: item.entryId,
          kind: item.kind,
          reference: item.reference,
          salesDocumentId: item.salesDocumentId,
          date: item.date,
          dueDate: item.dueDate ?? item.date,
          daysOverdue: Math.max(0, daysBetween(item.dueDate ?? item.date, d.fiscalDate)),
          amount: item.amount,
          settled: text4(D(item.amount).minus(D(item.remaining))),
          remaining: item.remaining,
        })),
      };
    },

    /** Largest overdue debt first, then largest debt, then client id so that pages never overlap. */
    async aging(
      tx: TenantTx,
      ctx: TenantContext,
      query: { onlyOverdue: 'true' | 'false'; cursor?: string | undefined; limit: number },
    ) {
      const d = inDossier(ctx);
      const byClient = Map.groupBy(
        await ledger.allOpenItems(tx, d, 'CUSTOMER'),
        (item) => item.partnerId,
      );
      const delivered = new Map(
        (
          await tx.partnerBalance.findMany({
            where: { dossierId: d.dossierId, side: 'CUSTOMER', uninvoicedDeliveries: { not: 0 } },
            select: { partnerId: true, uninvoicedDeliveries: true },
          })
        ).map((row) => [row.partnerId, D(row.uninvoicedDeliveries)]),
      );
      const rows = [...new Set([...byClient.keys(), ...delivered.keys()])]
        .map((clientId) => {
          const items = byClient.get(clientId) ?? [];
          const uninvoiced = delivered.get(clientId) ?? ZERO;
          const aging = age(items, d.fiscalDate);
          const oldest = items.find((item) => D(item.remaining).gt(ZERO));
          return {
            clientId,
            items,
            buckets: debtView(aging, uninvoiced),
            uninvoiced,
            overdue: overdueOf(aging),
            oldestDueDate: oldest ? (oldest.dueDate ?? oldest.date) : null,
          };
        })
        .filter((row) => query.onlyOverdue === 'false' || row.overdue.gt(ZERO))
        .sort(
          (a, b) =>
            b.overdue.cmp(a.overdue) ||
            D(b.buckets.totalDue).cmp(D(a.buckets.totalDue)) ||
            (a.clientId < b.clientId ? -1 : 1),
        );

      let rest = rows;
      if (query.cursor !== undefined) {
        const [overdue, due, clientId] = decodeCursor(cursorShape, query.cursor);
        rest = rows.filter((row) => {
          const order = row.overdue.cmp(D(overdue)) || D(row.buckets.totalDue).cmp(D(due));
          return order < 0 || (order === 0 && row.clientId > clientId);
        });
      }
      const page = rest.slice(0, query.limit);
      const last = page.at(-1);
      const known = new Map(
        (
          await tx.partner.findMany({
            where: { id: { in: page.map((row) => row.clientId) } },
            select: {
              id: true,
              code: true,
              legalName: true,
              legalNameAr: true,
              phone: true,
              partnerBalances: {
                where: { dossierId: d.dossierId, side: 'CUSTOMER' },
                select: { checksInPortfolio: true },
              },
            },
          })
        ).map((partner) => [partner.id, partner]),
      );
      return {
        asOf: d.fiscalDate,
        totals: debtView(
          age(
            rows.flatMap((row) => row.items),
            d.fiscalDate,
          ),
          sum(rows.map((row) => row.uninvoiced)),
        ),
        items: page.map((row) => {
          const partner = known.get(row.clientId);
          if (!partner) throw new Error(`Debt of an unknown partner ${row.clientId}`);
          return {
            clientId: row.clientId,
            code: partner.code,
            legalName: partner.legalName,
            legalNameAr: partner.legalNameAr,
            phone: partner.phone,
            oldestDueDate: row.oldestDueDate,
            buckets: row.buckets,
            checks: text4(D(partner.partnerBalances[0]?.checksInPortfolio ?? '0')),
          };
        }),
        nextCursor:
          last && rest.length > page.length
            ? encodeCursor([text4(last.overdue), last.buckets.totalDue, last.clientId])
            : null,
      };
    },
  };
}
