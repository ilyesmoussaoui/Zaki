import { api } from '@zaki/contracts';
import { route } from '@zaki/ui/testing';
import { defaultPack } from './catalog.js';
import { found, uuid, type MockArea } from './kit.js';
import { DOCUMENTS } from './sales.js';
import { CLIENTS, FAMILIES, PRODUCTS, TODAY, TVA, WAREHOUSES } from './world.js';
import { lastDayOf, monthsOf, shiftMonth, weekdayOf } from '../src/shared/calendar.js';

/** Two years of invented sales, always the same ones. Sums are in centimes. */

const REPS = ['Mourad Selmi', 'Lynda Kaci', 'Réda Ferhat'].map((name, index) => ({
  id: uuid(),
  code: `R${index + 1}`,
  name,
  nameAr: found(['مراد سلمي', 'ليندة قاسي', 'رضا فرحات'][index]),
}));

interface Sold {
  date: string;
  invoice: number;
  isAvoir: boolean;
  isCosted: boolean;
  client: number;
  product: number;
  rep: number;
  depot: number;
  packs: bigint;
  ht: bigint;
  cost: bigint;
  tva: bigint;
}

const cents = (value: string): bigint => {
  const [whole = '0', part = ''] = value.split('.');
  return BigInt(whole + part.padEnd(2, '0').slice(0, 2));
};
const wire = (value: bigint): string => {
  const digits = String(value < 0n ? -value : value).padStart(3, '0');
  return `${value < 0n ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}00`;
};
const total = <Item>(items: readonly Item[], of: (item: Item) => bigint): bigint =>
  items.reduce((sum, item) => sum + of(item), 0n);

let made: Sold[] | null = null;
function history(): Sold[] {
  if (made) return made;
  let state = 20_261_225;
  /** A whole number under `limit`, the same at every opening. */
  const draw = (limit: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % limit;
  };
  const sold: Sold[] = [];
  let invoice = 0;
  const first = `${Number(TODAY.slice(0, 4)) - 1}-01-01`;
  const date = new Date(`${first}T00:00:00Z`);
  for (; ; date.setUTCDate(date.getUTCDate() + 1)) {
    const day = date.toISOString().slice(0, 10);
    if (day > TODAY) break;
    if (weekdayOf(day) === 5) continue;
    // Business grows, slows in August, and Saturdays are short.
    const age = Math.floor((date.getTime() - Date.parse(first)) / 86_400_000);
    const month = day.slice(5, 7);
    const pace = 5 + Math.floor(age / 150) + (month === '12' ? 2 : month === '08' ? -3 : 0);
    const count = Math.max(1, (weekdayOf(day) === 6 ? pace - 3 : pace) + draw(4) - 1);
    for (let i = 0; i < count; i++) {
      invoice++;
      // The first clients of the list buy the most.
      const client = Math.min(draw(CLIENTS.length), draw(CLIENTS.length));
      const isAvoir = draw(28) === 0;
      const isVan = !isAvoir && draw(9) === 0;
      const lines = isAvoir ? 1 : 2 + draw(5);
      for (let j = 0; j < lines; j++) {
        const product = draw(PRODUCTS.length);
        const item = found(PRODUCTS[product]);
        const pack = defaultPack(item);
        const packs = BigInt(isAvoir ? 1 + draw(4) : 4 + draw(34));
        // A regular client gets a little off, and now and then too much.
        const off = draw(130) === 0 ? 16 : draw(5);
        const ht = (cents(item.price) * packs * BigInt(100 - off)) / 100n;
        const cost = cents(item.pmp) * BigInt(pack.baseQuantity.split('.')[0] ?? '1') * packs;
        const sign = isAvoir ? -1n : 1n;
        sold.push({
          date: day,
          invoice,
          isAvoir,
          // The van of today has not brought its costs back.
          isCosted: !(isVan && day === TODAY),
          client,
          product,
          rep: client % REPS.length,
          depot: draw(4) === 0 ? 1 : 0,
          packs: sign * packs,
          ht: sign * ht,
          cost: sign * cost,
          tva: (sign * ht * BigInt(TVA[item.tvaCode ?? ''] ?? '0')) / 100n,
        });
      }
    }
  }
  return (made = sold);
}

interface Range {
  from: string;
  to: string;
}
function rangesOf(period: string): { range: Range; previous: Range } {
  const clip = (from: string, to: string) => ({ from, to: to > TODAY ? TODAY : to });
  if (period.length === 4) {
    const range = clip(`${period}-01-01`, `${period}-12-31`);
    const before = String(Number(period) - 1);
    return { range, previous: { from: `${before}-01-01`, to: `${before}${range.to.slice(4)}` } };
  }
  const range = clip(`${period}-01`, lastDayOf(period));
  const before = shiftMonth(period, -1);
  const end = lastDayOf(before);
  const sameDay = `${before}${range.to.slice(7)}`;
  const isOver = range.to === lastDayOf(period);
  return {
    range,
    previous: { from: `${before}-01`, to: isOver || sameDay > end ? end : sameDay },
  };
}

const within = ({ from, to }: Range) =>
  history().filter((line) => line.date >= from && line.date <= to);
const invoicesIn = (lines: readonly Sold[]) =>
  new Set(lines.filter((line) => !line.isAvoir).map((line) => line.invoice)).size;

function subjectOf(by: api.ReportDimension, line: Sold) {
  if (by === 'REP') return found(REPS[line.rep]);
  if (by === 'CLIENT') {
    const { id, code, legalName, legalNameAr } = found(CLIENTS[line.client]);
    return { id, code, name: legalName, nameAr: legalNameAr };
  }
  if (by === 'WAREHOUSE') {
    const { id, code, name, nameAr } = found(WAREHOUSES[line.depot]);
    return { id, code, name, nameAr };
  }
  const product = found(PRODUCTS[line.product]);
  if (by === 'PRODUCT') {
    const { id, sku, nameFr, nameAr } = product;
    return { id, code: sku, name: nameFr, nameAr };
  }
  const { id, code, nameFr, nameAr } = found(
    FAMILIES.find((family) => family.id === product.familyId),
  );
  return { id, code, name: nameFr, nameAr };
}
const groupBy = (lines: readonly Sold[], keyOf: (line: Sold) => string) => {
  const groups = new Map<string, Sold[]>();
  for (const line of lines) {
    const key = keyOf(line);
    const group = groups.get(key);
    if (group) group.push(line);
    else groups.set(key, [line]);
  }
  return groups;
};

const rateOf = (margin: bigint, ht: bigint) => {
  if (ht <= 0n) return null;
  const twice = (margin * 20_000n) / ht;
  const hundredths = (twice + (twice < 0n ? -1n : 1n)) / 2n;
  return wire(hundredths).slice(0, -2);
};
const marginOf = (lines: readonly Sold[]) => {
  const costed = lines.filter((line) => line.isCosted);
  const [ht, cost] = [total(costed, (line) => line.ht), total(costed, (line) => line.cost)];
  return {
    turnover: wire(ht),
    cost: wire(cost),
    margin: wire(ht - cost),
    rate: rateOf(ht - cost, ht),
  };
};
const salesOf = (lines: readonly Sold[]) => {
  const [invoiced, credited] = [
    lines.filter((line) => !line.isAvoir),
    lines.filter((line) => line.isAvoir),
  ];
  return {
    turnover: wire(total(lines, (line) => line.ht)),
    turnoverTtc: wire(total(lines, (line) => line.ht + line.tva)),
    invoiced: wire(total(invoiced, (line) => line.ht)),
    credited: wire(-total(credited, (line) => line.ht)),
    invoices: invoicesIn(lines),
    avoirs: new Set(credited.map((line) => line.invoice)).size,
    clients: new Set(invoiced.map((line) => line.client)).size,
  };
};

function cut({ period, by }: { period: string; by?: api.ReportDimension | undefined }) {
  const { range, previous } = rangesOf(period);
  const [lines, earlier] = [within(range), within(previous)];
  const step = period.length === 4 ? 7 : 10;
  const year = period.slice(0, 4);
  const way = by ?? 'CLIENT';
  const before = groupBy(earlier, (line) => subjectOf(way, line).id);
  const now = groupBy(lines, (line) => subjectOf(way, line).id);
  const byMonth = groupBy(within({ from: `${year}-01-01`, to: `${year}-12-31` }), (line) =>
    line.date.slice(0, 7),
  );
  return {
    base: { period, range, previousRange: previous },
    lines,
    earlier,
    series: [...groupBy(lines, (line) => line.date.slice(0, step))],
    months: monthsOf(Number(year)).map((month) => ({
      month,
      lines: byMonth.get(month) ?? [],
    })),
    groups: [...new Set([...now.keys(), ...before.keys()])].map((id) => {
      const [here, there] = [now.get(id) ?? [], before.get(id) ?? []];
      return { subject: subjectOf(way, found(here[0] ?? there[0])), here, there };
    }),
  };
}

export const reports: MockArea = (state) => [
  route(api.reports.sales, ({ query }) => {
    const { base, lines, earlier, series, months, groups } = cut(query);
    const waiting = DOCUMENTS.filter(
      (doc) =>
        doc.type === 'BL' &&
        doc.status === 'VALIDATED' &&
        doc.fulfilmentStatus !== 'COMPLETE' &&
        doc.issueDate >= base.range.from &&
        doc.issueDate <= base.range.to,
    );
    return {
      ...base,
      now: salesOf(lines),
      previous: salesOf(earlier),
      series: series.map(([on, of]) => ({ on, turnover: wire(total(of, (line) => line.ht)) })),
      months: months.map(({ month, lines: of }) => ({
        period: month,
        turnover: wire(total(of, (line) => line.ht)),
      })),
      rows: groups
        .sort((a, b) => Number(total(b.here, (line) => line.ht) - total(a.here, (line) => line.ht)))
        .map(({ subject, here, there }) => ({
          ...subject,
          quantity: query.by === 'PRODUCT' ? `${total(here, (line) => line.packs)}.0000` : null,
          invoices: invoicesIn(here),
          turnover: wire(total(here, (line) => line.ht)),
          previousTurnover: wire(total(there, (line) => line.ht)),
        })),
      others: null,
      uninvoiced: {
        deliveries: waiting.length,
        amount: wire(total(waiting, (doc) => cents(doc.totalHt))),
      },
    };
  }),
  route(api.reports.margins, ({ query }) => {
    const { base, lines, earlier, series, months, groups } = cut(query);
    const waiting = lines.filter((line) => !line.isCosted);
    const gain = (of: readonly Sold[]) =>
      total(
        of.filter((line) => line.isCosted),
        (line) => line.ht - line.cost,
      );
    return {
      ...base,
      now: marginOf(lines),
      previous: marginOf(earlier),
      series: series.map(([on, of]) => {
        const { margin, rate } = marginOf(of);
        return { on, margin, rate };
      }),
      months: months.map(({ month, lines: of }) => ({ period: month, rate: marginOf(of).rate })),
      rows: groups
        .sort((a, b) => Number(gain(b.here) - gain(a.here)))
        .map(({ subject, here, there }) => ({
          ...subject,
          ...marginOf(here),
          previousRate: marginOf(there).rate,
        })),
      others: null,
      uncosted: { documents: invoicesIn(waiting), turnover: wire(total(waiting, (l) => l.ht)) },
      belowCost: lines
        .filter((line) => line.isCosted && !line.isAvoir && line.cost > line.ht)
        .sort((a, b) => Number(b.cost - b.ht - (a.cost - a.ht)))
        .slice(0, 20)
        .map((line) => {
          const [client, product] = [found(CLIENTS[line.client]), found(PRODUCTS[line.product])];
          return {
            documentId: found(DOCUMENTS.find((doc) => doc.type === 'FACTURE')).id,
            number: `FAC-${line.date.slice(0, 4)}-${String(line.invoice).padStart(6, '0')}`,
            issueDate: line.date,
            productName: product.nameFr,
            productNameAr: product.nameAr,
            clientName: client.legalName,
            clientNameAr: client.legalNameAr,
            loss: wire(line.cost - line.ht),
            approvedBy: line.invoice % 3 === 0 ? null : (state.users[1]?.fullName ?? null),
          };
        }),
    };
  }),
];
