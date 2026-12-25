import { agingView, age } from '../../../partners/index.js';
import { ALERT_LIST, isOpen, type AlertFacts, type EntitlementSnapshot } from '@zaki/contracts';
import { D, rateOf, sum, text4, ZERO } from '../domain/amounts.js';
import { addDays, timeOf, type IsoDate } from '../domain/calendar.js';
import type { OwnerDeps } from '../ports.js';
import { countAlerts, latestAlert, startOfDay, wasTold } from '../repository/alerts.js';
import * as figures from '../repository/figures.js';
import { watching, type Watch } from './watching.js';

type DigestFacts = Extract<AlertFacts, { code: 'DAILY_DIGEST' }>;

async function digestOf(deps: OwnerDeps, w: Watch, date: IsoDate): Promise<DigestFacts> {
  const { tx, company } = w;
  const sales = await figures.salesOf(tx, company, date);
  const held = await figures.holdings(tx, company);
  const debts = await deps.partners.ledger.allOpenItems(
    tx,
    {
      ...company,
      userId: null,
      requestId: 'daily-digest',
      now: w.now,
      fiscalDate: date,
      entitlements: w.entitlements,
    },
    'CUSTOMER',
  );
  const aging = agingView(age(debts, date));
  const boxes = await figures.cashboxes(tx, company, date);
  return {
    code: 'DAILY_DIGEST',
    data: {
      date,
      ttc: text4(sales.ttc),
      ht: text4(sales.ht),
      invoices: sales.invoices,
      margin: sales.marginHt.eq(ZERO) ? null : text4(sales.margin),
      marginRate: rateOf(sales.margin, sales.marginHt),
      cash: text4(held.cash),
      bank: text4(held.bank),
      checks: text4(held.checks),
      overdue: text4(sum([aging.d0to30, aging.d31to60, aging.d61to90, aging.over90])),
      alerts: await countAlerts(tx, company, date),
      notClosed: boxes.filter((box) => box.openSince !== null).map((box) => box.name),
    },
  };
}

const send = async (deps: OwnerDeps, w: Watch, date: IsoDate) =>
  void (await w.tell({ facts: await digestOf(deps, w, date), key: date }));

/** Leaves with the last closing of today, when no cashbox still holds an open day. */
export async function closeOfDay(deps: OwnerDeps, w: Watch, date: IsoDate): Promise<void> {
  if (date !== w.today || !w.rule('DAILY_DIGEST')) return;
  const boxes = await figures.cashboxes(w.tx, w.company, date);
  if (boxes.some((box) => box.openSince !== null)) return;
  await send(deps, w, date);
}

/** At the chosen hour, for a day whose cashboxes were not all closed. */
async function fallback(deps: OwnerDeps, w: Watch): Promise<void> {
  const rule = w.rule('DAILY_DIGEST');
  if (!rule) return;
  // Before that hour, yesterday is looked at: this server may have been off last night.
  const date = timeOf(w.now) >= (rule.sendAt ?? '') ? w.today : addDays(w.today, -1);
  if (rule.createdAt >= startOfDay(addDays(date, 1))) return;
  if (await wasTold(w.tx, rule, date)) return;
  if (await figures.hadActivity(w.tx, w.company, date)) await send(deps, w, date);
}

const MORNING = '08:00';
const REMIND_AFTER_DAYS = 7;

/** Each morning, when there is something new. The same list comes back after a week. */
async function morning(w: Watch): Promise<void> {
  if (timeOf(w.now) < MORNING) return;
  const lowRule = w.rule('LOW_STOCK');
  if (lowRule && !(await wasTold(w.tx, lowRule, w.today))) {
    const last = await latestAlert(w.tx, lowRule);
    const known = new Set(
      last?.facts.code === 'LOW_STOCK' ? last.facts.data.products.map((p) => p.productId) : [],
    );
    const low = await figures.lowStock(w.tx, w.company, w.today);
    const fresh = low.filter((p) => !known.has(p.productId));
    if (isDue(w, last?.at, low.length, fresh.length)) {
      const products = [...fresh, ...low.filter((p) => known.has(p.productId))]
        .slice(0, ALERT_LIST)
        .map(({ productId, name, nameAr }) => ({ productId, name, nameAr }));
      await w.tell({
        facts: { code: 'LOW_STOCK', data: { count: low.length, products } },
        key: w.today,
      });
    }
  }
  const lotRule = w.rule('EXPIRING_LOT');
  if (lotRule && !(await wasTold(w.tx, lotRule, w.today))) {
    const days = lotRule.days ?? 30;
    const last = await latestAlert(w.tx, lotRule);
    const known = new Set(
      last?.facts.code === 'EXPIRING_LOT' ? last.facts.data.lots.map((l) => l.lotId) : [],
    );
    const all = await figures.expiringLots(w.tx, w.company, addDays(w.today, days));
    const fresh = all.filter((lot) => !known.has(lot.lotId));
    if (isDue(w, last?.at, all.length, fresh.length)) {
      const lots = [...fresh, ...all.filter((lot) => known.has(lot.lotId))]
        .slice(0, ALERT_LIST)
        .map(({ value: _, ...lot }) => lot);
      const value = text4(sum(all.map((lot) => D(lot.value))));
      await w.tell({
        facts: { code: 'EXPIRING_LOT', data: { count: all.length, days, value, lots } },
        key: w.today,
      });
    }
  }
}
const isDue = (w: Watch, last: Date | undefined, all: number, fresh: number): boolean =>
  all > 0 &&
  (fresh > 0 || !last || w.now.getTime() - last.getTime() >= REMIND_AFTER_DAYS * 86_400_000);

const isWatched = (snapshot: EntitlementSnapshot) => isOpen({ module: 'owner_alerts' }, snapshot);

/** Goes round every company. One that fails does not hold back the others. */
export async function goRound(deps: OwnerDeps): Promise<void> {
  for (const company of await deps.db.companiesToWatch()) {
    try {
      if (!isWatched(await deps.snapshots.current(company.tenantId, deps.clock()))) continue;
      await deps.db.withTenant(company, async (tx) => {
        const w = await watching(deps, tx, company);
        if (!w) return;
        await morning(w);
        await fallback(deps, w);
      });
    } catch (err) {
      deps.log.error({ err, ...company }, 'The owner of a company was not told');
    }
  }
}
