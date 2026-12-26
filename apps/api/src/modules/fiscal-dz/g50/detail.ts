import type { api } from '@zaki/contracts';
import {
  D,
  g50LineOf,
  ruleset as read,
  sum,
  toAmount,
  type LegalRuleset,
} from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import { nextOpenDay } from '../domain/calendar.js';
import {
  addMonths,
  fromDbDate,
  lastDayOf,
  type IsoDate,
  type MonthStart,
} from '../domain/dates.js';
import type { CheckScope, DeclarationCheck, DeclarationProbe } from '../ports.js';
import { rulesetById, rulesetOn } from '../rulesets.js';
import { countDocuments, type EntryGroup, type MonthFigures } from './figures.js';

export type Detail = api.G50Detail;
type Line = Detail['lines'][number];

/** The 20th of the next month, or the next open day. */
export function dueDate(ruleset: LegalRuleset, month: MonthStart): IsoDate {
  const day = read.number(ruleset, 'g50_due_day').toFixed().padStart(2, '0');
  return nextOpenDay(`${addMonths(month, 1).slice(0, 7)}-${day}`);
}

const figuresOf = (groups: readonly EntryGroup[]) => ({
  base: toAmount(sum(groups.map((g) => g.base))),
  amount: toAmount(sum(groups.map((g) => g.amount))),
  documents: countDocuments(groups),
});

/** Every line of the form, also the empty ones, then any rate the form does not name. */
export function presentLines(ruleset: LegalRuleset, m: MonthFigures): Line[] {
  const byKey = Map.groupBy(m.groups, (g) => g50LineOf(g));
  const known = new Map(ruleset.g50Lines.map((l) => [l.internalKey, l]));
  const stored =
    m.filing?.status === 'FILED'
      ? new Map(m.filing.g50FilingLines.map((l) => [l.internalKey, l]))
      : null;
  const computed = new Map(m.computed.lines.map((l) => [l.key, l]));
  const extra = [...(stored ?? computed).keys()].filter((key) => !known.has(key)).sort();
  // A rate without its own line stands right after the other sales.
  const lastSale = Math.max(
    0,
    ...ruleset.g50Lines.filter((l) => l.internalKey.startsWith('SALES_')).map((l) => l.position),
  );
  const order = [
    ...ruleset.g50Lines.map((l) => ({ key: l.internalKey, at: l.position })),
    ...extra.map((key) => ({ key, at: lastSale })),
  ].sort((a, b) => a.at - b.at);

  return order.map(({ key }) => {
    const form = known.get(key);
    const live = computed.get(key);
    const frozen = stored?.get(key);
    const groups = byKey.get(key) ?? [];
    const rate = frozen?.rate?.toFixed(4) ?? (live?.rate ? toAmount(live.rate) : null);
    const isSale = key.startsWith('SALES_');
    const percent = rate === null ? '' : D(rate).toFixed().replace('.', ',');
    return {
      key,
      officialCode: frozen ? frozen.officialCode : (form?.officialCode ?? null),
      labelFr: form?.labelFr ?? `Ventes à ${percent} %`,
      labelAr: form?.labelAr ?? `المبيعات بنسبة ${percent} %`,
      rate: isSale && key !== 'SALES_EXEMPT' ? (rate ?? saleRate(ruleset, key)) : null,
      base: frozen?.base.toFixed(4) ?? toAmount(live?.base ?? '0'),
      amount: frozen?.amount.toFixed(4) ?? toAmount(live?.amount ?? '0'),
      documents: frozen?.entriesCount ?? figuresOf(groups).documents,
      avoirs: isSale ? figuresOf(groups.filter((g) => g.isNegative)) : null,
      hasEntries: groups.length > 0,
    };
  });
}

const saleRate = (ruleset: LegalRuleset, key: string) => {
  const found = ruleset.tvaRates.find((r) => `SALES_${r.code}` === key);
  return found ? toAmount(found.rate) : null;
};

function refusals(m: MonthFigures): Detail['refused'] {
  const refused = m.groups.filter((g) => g.reason !== null && !g.isDeductible);
  return [...Map.groupBy(refused, (g) => g.reason)].flatMap(([reason, groups]) =>
    reason === null ? [] : [{ reason, ...figuresOf(groups) }],
  );
}

const check = (
  code: DeclarationCheck['code'],
  severity: DeclarationCheck['severity'],
  count = 1,
  params: DeclarationCheck['params'] = {},
): DeclarationCheck => ({ code, severity, count, params });

async function checksOf(
  tx: TenantTx,
  scope: CheckScope & { readonly today: IsoDate },
  ruleset: LegalRuleset,
  m: MonthFigures,
  previous: MonthFigures | null,
  probes: readonly DeclarationProbe[],
): Promise<DeclarationCheck[]> {
  const found: DeclarationCheck[] = [];
  if (scope.today <= scope.to) found.push(check('MONTH_NOT_OVER', 'BLOCKER'));
  if (previous && !m.isFirst && previous.filing?.status !== 'FILED') {
    found.push(
      check('PREVIOUS_MONTH_NOT_FILED', 'WARNING', 1, { month: previous.month.slice(0, 7) }),
    );
  }
  const refused = new Map(refusals(m).map((r) => [r.reason, r]));
  for (const [reason, code] of [
    ['MISSING_IDENTITY', 'SUPPLIER_IDENTITY_MISSING'],
    ['CASH_OVER_LIMIT', 'CASH_OVER_LIMIT'],
    ['EXPIRED', 'EXPIRED_DEDUCTION'],
  ] as const) {
    const r = refused.get(reason);
    if (r) found.push(check(code, 'WARNING', r.documents, { amount: r.amount }));
  }
  // Tax that belonged to a month already filed. A penalty may apply, so a person decides.
  const late = m.groups.filter((g) => g.kind === 'TVA_COLLECTED' && g.isLate);
  if (late.length > 0) {
    const { documents, amount } = figuresOf(late);
    found.push(check('LATE_COLLECTED_TAX', 'WARNING', documents, { amount }));
  }
  if (!D(m.totals.turnoverExempt).isZero() && !D(m.totals.deductible).isZero()) {
    const year = +m.month.slice(0, 4);
    const set = await tx.dossierProrata.count({ where: { dossierId: scope.dossierId, year } });
    if (set === 0) found.push(check('PRORATA_MISSING', 'WARNING', 1, { year: String(year) }));
  }
  if (ruleset.g50Lines.every((l) => l.officialCode === null)) {
    found.push(check('OFFICIAL_CODES_UNCONFIRMED', 'WARNING'));
  }
  for (const probe of probes) {
    for (const c of await probe(tx, scope)) {
      // A legal deadline does not wait for a repair, so here a broken chain only warns.
      found.push(c.code === 'CHAIN_BROKEN' ? { ...c, severity: 'WARNING' } : c);
    }
  }
  return found;
}

export async function presentDetail(
  tx: TenantTx,
  scope: { tenantId: string; dossierId: string; now: Date; today: IsoDate },
  { m, previous }: { m: MonthFigures; previous: MonthFigures | null },
  probes: readonly DeclarationProbe[],
): Promise<{ detail: Detail; ruleset: LegalRuleset }> {
  const { filing } = m;
  const isFiled = filing?.status === 'FILED';
  const to = lastDayOf(m.month);
  const ruleset = isFiled ? await rulesetById(tx, filing.rulesetId) : await rulesetOn(tx, to);
  const checks = isFiled
    ? // The month before was corrected after this return was sent.
      m.expectedCredit !== null && !D(m.expectedCredit).eq(m.totals.creditBroughtForward)
      ? [
          check('CREDIT_CHANGED', 'WARNING', 1, {
            filed: m.totals.creditBroughtForward,
            now: m.expectedCredit,
          }),
        ]
      : []
    : await checksOf(tx, { ...scope, from: m.month, to }, ruleset, m, previous, probes);
  return {
    ruleset,
    detail: {
      month: m.month.slice(0, 7),
      status: filing?.status ?? 'OPEN',
      revision: filing?.revision ?? 0,
      dueDate: dueDate(ruleset, m.month),
      toPay: m.totals.toPay,
      filedOn: filing?.filedOn ? fromDbDate(filing.filedOn) : null,
      version: filing?.version ?? 0,
      lines: presentLines(ruleset, m),
      refused: refusals(m),
      totals: m.totals,
      checks,
      creditIsManual: m.isFirst,
      reference: filing?.filingReference ?? null,
      ruleset: { code: ruleset.code, version: ruleset.version },
      proof:
        filing?.recordHash && filing.sequenceNo
          ? { sequenceNo: filing.sequenceNo.toString(), recordHash: filing.recordHash }
          : null,
    },
  };
}
