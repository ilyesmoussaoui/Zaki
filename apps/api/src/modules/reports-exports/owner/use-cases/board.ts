import { ALERT_CODES, isOpen, type api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../../platform/database/index.js';
import {
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../../platform/kernel/index.js';
import { age, agingView } from '../../../partners/index.js';
import { D, rateOf, sum, text4, ZERO } from '../domain/amounts.js';
import { addDays, daysBetween } from '../domain/calendar.js';
import type { OwnerDeps } from '../ports.js';
import { listAlerts, startOfDay } from '../repository/alerts.js';
import * as figures from '../repository/figures.js';
import { presentAlerts, readableCodes } from './alerts.js';

type Board = z.input<typeof api.ownerBoard>;

const DAYS = 14;
const DEBTORS = 6;
const ROWS = 8;

export async function readBoard(deps: OwnerDeps, ctx: TenantContext): Promise<Board> {
  const c = inDossier(ctx);
  const seesCost = ctx.can('inventory.cost.read');
  return deps.db.withTenant(ctx, async (tx) => {
    const today = ctx.fiscalDate;
    const sales = await figures.salesOf(tx, c, today);
    const collected = await figures.collectedOn(tx, c, today);
    const held = await figures.holdings(tx, c);
    const low = await figures.lowStock(tx, c, today);
    return {
      asOf: ctx.now.toISOString(),
      date: today,
      sales: {
        ttc: text4(sales.ttc),
        ht: text4(sales.ht),
        invoices: sales.invoices,
        avoirs: sales.avoirs,
        avoirsTtc: text4(sales.avoirsTtc),
        deliveredTtc: await figures.deliveredNotInvoiced(tx, c, today),
        ...(seesCost
          ? {
              margin: {
                amount: text4(sales.margin),
                rate: rateOf(sales.margin, sales.marginHt),
                waiting: sales.waiting,
              },
            }
          : {}),
      },
      days: await figures.lastDays(tx, c, today, DAYS),
      collected: { total: text4(sum(Object.values(collected))), ...texts(collected) },
      holdings: texts(held),
      toPay: await toPay(deps, tx, c),
      receivables: await receivables(deps, tx, c),
      lowStock: {
        count: low.length,
        items: low.slice(0, ROWS).map((product) => ({
          ...product,
          onHand: text4(product.onHand),
          minimum: text4(product.minimum),
        })),
      },
      ...(isOpen({ module: 'batch_fefo' }, c.entitlements)
        ? { lots: await lots(tx, c, seesCost) }
        : {}),
      closings: (await figures.cashboxes(tx, c, today)).map((box) => ({
        accountId: box.accountId,
        name: box.name,
        nameAr: box.nameAr,
        isVan: box.isVan,
        state:
          box.openSince === null
            ? ('CLOSED' as const)
            : box.openSince < today
              ? ('LATE' as const)
              : ('OPEN' as const),
        difference: box.difference && text4(box.difference),
        since: box.openSince,
      })),
      ...(ctx.can('owner.alert.read')
        ? {
            alerts: presentAlerts(
              await listAlerts(tx, c, {
                codes: readableCodes(ctx, ALERT_CODES).filter((code) => code !== 'DAILY_DIGEST'),
                from: startOfDay(today),
                limit: ROWS - 1,
              }),
              seesCost,
            ),
          }
        : {}),
    };
  });
}

const texts = (places: figures.ByPlace) => ({
  cash: text4(places.cash),
  bank: text4(places.bank),
  checks: text4(places.checks),
});

/**
 * An invoice paid in instalments is due on their dates. Any other is due on its own date.
 * Credits of a supplier are not deducted: nobody has decided yet which invoice they pay.
 */
async function toPay(deps: OwnerDeps, tx: TenantTx, c: DossierContext): Promise<Board['toPay']> {
  const planned = await figures.plannedPayments(tx, c);
  const inInstalments = new Set(planned.map((row) => row.purchaseDocumentId));
  const debts = (await deps.partners.ledger.allOpenItems(tx, c, 'SUPPLIER')).filter(
    (item) =>
      D(item.remaining).gt(ZERO) &&
      !(item.purchaseDocumentId && inInstalments.has(item.purchaseDocumentId)),
  );
  const until = addDays(c.fiscalDate, 7);
  const due = [
    ...planned,
    ...debts.map((item) => ({
      id: item.entryId,
      partnerId: item.partnerId,
      dueDate: item.dueDate ?? item.date,
      amount: item.remaining,
    })),
  ]
    .filter((row) => row.dueDate <= until)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  const shown = due.slice(0, ROWS);
  const cards = await cardsOf(
    tx,
    c,
    shown.map((row) => row.partnerId),
  );
  return {
    total: text4(sum(due.map((row) => row.amount))),
    count: due.length,
    items: shown.map((row) => {
      const { name, nameAr } = cards(row.partnerId);
      const { id, dueDate } = row;
      return { id, dueDate, amount: text4(row.amount), supplier: { name, nameAr } };
    }),
  };
}

async function receivables(
  deps: OwnerDeps,
  tx: TenantTx,
  c: DossierContext,
): Promise<Board['receivables']> {
  const debts = (await deps.partners.ledger.allOpenItems(tx, c, 'CUSTOMER')).filter((item) =>
    D(item.remaining).gt(ZERO),
  );
  const { notDue, d0to30, d31to60, d61to90, over90, total } = agingView(age(debts, c.fiscalDate));
  const late = new Map<string, { overdue: ReturnType<typeof D>; daysLate: number }>();
  for (const item of debts) {
    const days = daysBetween(item.dueDate ?? item.date, c.fiscalDate);
    if (days <= 0) continue;
    const known = late.get(item.partnerId);
    late.set(item.partnerId, {
      overdue: (known?.overdue ?? ZERO).plus(D(item.remaining)),
      daysLate: Math.max(known?.daysLate ?? 0, days),
    });
  }
  const worst = [...late].sort(([, a], [, b]) => b.overdue.comparedTo(a.overdue)).slice(0, DEBTORS);
  const cards = await cardsOf(
    tx,
    c,
    worst.map(([id]) => id),
  );
  return {
    ...{ total, notDue, d0to30, d31to60, d61to90, over90 },
    overdue: text4(sum([d0to30, d31to60, d61to90, over90])),
    debtors: worst.map(([clientId, { overdue, daysLate }]) => {
      const { name, nameAr, wilayaCode } = cards(clientId);
      return { clientId, name, nameAr, wilayaCode, overdue: text4(overdue), daysLate };
    }),
  };
}

async function cardsOf(tx: TenantTx, c: DossierContext, ids: readonly string[]) {
  const cards = new Map((await figures.partnerCards(tx, c, ids)).map((card) => [card.id, card]));
  return (id: string): figures.PartnerCard => {
    const card = cards.get(id);
    if (!card) throw new Error(`Partner ${id} is in the ledger but does not exist`);
    return card;
  };
}

/** Each lot is counted once, in the nearest band. */
async function lots(tx: TenantTx, c: DossierContext, seesCost: boolean): Promise<Board['lots']> {
  const today = c.fiscalDate;
  const all = await figures.expiringLots(tx, c, addDays(today, 90));
  const band = (from: number, to: number) => {
    const inside = all.filter(({ expiresOn }) => {
      const left = daysBetween(today, expiresOn);
      return left >= from && left <= to;
    });
    return {
      count: inside.length,
      ...(seesCost ? { value: text4(sum(inside.map((lot) => lot.value))) } : {}),
    };
  };
  return { expired: band(-Infinity, -1), d30: band(0, 30), d60: band(31, 60), d90: band(61, 90) };
}
