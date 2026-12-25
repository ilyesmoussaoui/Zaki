import type { api } from '@zaki/contracts';
import { countedAmount, D, sum, toAmount, type LegalRuleset } from '@zaki/fiscal-engine';
import { z } from 'zod';
import { buildXlsx, XLSX_TYPE, type Cell, type Column } from '../../../platform/archive/index.js';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { fromDbDate, lastDayOf, toDbDate, type MonthStart } from '../domain/dates.js';
import type { Deps } from '../ports.js';
import { rulesetOn } from '../rulesets.js';
import { dueDate } from './detail.js';
import { firstMonth, monthFigures } from './figures.js';
import { detailOf } from './filing.js';

type Answer<E extends { response: z.ZodType }> = Promise<z.input<E['response']>>;

const later = (a: string, b: string) => (a > b ? a : b);
const earlier = (a: string, b: string) => (a < b ? a : b);

export function readYear(
  deps: Deps,
  ctx: TenantContext,
  year: number,
): Answer<typeof api.g50.year> {
  const { dossierId } = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const from = later(`${year}-01-01`, await firstMonth(tx, dossierId));
    const to = earlier(`${year}-12-01`, `${ctx.fiscalDate.slice(0, 7)}-01`);
    if (from > to) return { year, months: [] };
    const rulesets = new Map<string, LegalRuleset | null>();
    const rulesetFor = async (month: MonthStart) => {
      const known = [...rulesets.values()].find(
        (r) => r && r.effectiveFrom <= month && (r.effectiveTo ?? '9999') >= lastDayOf(month),
      );
      if (known) return known;
      const found = await rulesetOn(tx, lastDayOf(month)).catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'fiscal.ruleset_missing') return null;
        throw error;
      });
      rulesets.set(month, found);
      return found;
    };
    const months = [];
    for (const m of await monthFigures(tx, dossierId, from, to)) {
      const ruleset = await rulesetFor(m.month);
      months.push({
        month: m.month.slice(0, 7),
        status: m.filing?.status ?? ('OPEN' as const),
        revision: m.filing?.revision ?? 0,
        dueDate: ruleset && dueDate(ruleset, m.month),
        toPay: m.totals.toPay,
        filedOn: m.filing?.filedOn ? fromDbDate(m.filing.filedOn) : null,
      });
    }
    return { year, months };
  });
}

/** The reverse of `g50LineOf`: which entries stand behind a line. */
function behind(line: string): Prisma.TaxEntryWhereInput | null {
  const purchase = { kind: 'TVA_DEDUCTIBLE' as const };
  switch (line) {
    case 'REFUSED':
      return { ...purchase, isDeductible: false };
    case 'SALES_EXEMPT':
      return { kind: 'TVA_COLLECTED', OR: [{ rate: null }, { rate: 0 }] };
    case 'TVA_REGULARISATION':
      return { kind: 'TVA_REGULARISATION' };
    case 'DEDUCTIBLE_GOODS_SERVICES':
      return { ...purchase, isDeductible: true, isLate: false, isCapitalGood: false };
    case 'DEDUCTIBLE_CAPITAL_GOODS':
      return { ...purchase, isDeductible: true, isLate: false, isCapitalGood: true };
    case 'DEDUCTIBLE_CATCHUP':
      return { ...purchase, isDeductible: true, isLate: true };
    case 'STAMP_DUTY':
      return { kind: 'STAMP_DUTY' };
    case 'IRG_SALARIES':
      return { kind: 'IRG_WITHHELD' };
    default: {
      const rate = /^SALES_TVA(\d{1,3}(?:_\d{1,4})?)$/.exec(line)?.[1]?.replace('_', '.');
      return rate ? { kind: 'TVA_COLLECTED', rate } : null;
    }
  }
}

const isNegative = {
  OR: [{ baseHt: { lt: 0 } }, { taxAmount: { lt: 0 } }],
} satisfies Prisma.TaxEntryWhereInput;

type EntryRow = Prisma.TaxEntryGetPayload<object>;
const counted = (e: EntryRow) =>
  e.isDeductible
    ? toAmount(
        countedAmount({
          kind: e.kind,
          rate: null,
          base: e.baseHt.toFixed(4),
          amount: e.taxAmount.toFixed(4),
          isLate: e.isLate,
          isDeductible: true,
          isCapitalGood: e.isCapitalGood,
          prorata: e.prorataRate?.toFixed(4) ?? null,
        }),
      )
    : toAmount('0');

const presentEntry = (e: EntryRow): z.input<typeof api.taxEntry> => ({
  id: e.id,
  kind: e.kind,
  source: e.source,
  sourceId: e.sourceId,
  documentNumber: e.documentNumber,
  documentDate: e.documentDate && fromDbDate(e.documentDate),
  taxPointDate: fromDbDate(e.taxPointDate),
  partnerId: e.partnerId,
  partnerName: e.partnerName,
  partnerNif: e.partnerNif,
  rate: e.rate?.toFixed(4) ?? null,
  base: e.baseHt.toFixed(4),
  amount: e.taxAmount.toFixed(4),
  counted: counted(e),
  isLate: e.isLate,
  nonDeductibleReason: e.nonDeductibleReason,
});

export function listEntries(
  deps: Deps,
  ctx: TenantContext,
  month: string,
  query: z.output<typeof api.g50.entries.query>,
): Answer<typeof api.g50.entries> {
  const { dossierId } = inDossier(ctx);
  const where = behind(query.line);
  if (!where) throw new AppError('resource.not_found');
  const after = query.cursor ? decodeCursor(z.uuid(), query.cursor) : null;
  const sides = { ALL: {}, AVOIRS: isNegative, INVOICES: { NOT: isNegative } };
  return deps.db.withTenant(ctx, async (tx) => {
    const rows = await tx.taxEntry.findMany({
      where: {
        AND: [
          { dossierId, declaredPeriod: toDbDate(`${month}-01`) },
          where,
          sides[query.part],
          after ? { id: { gt: after } } : {},
        ],
      },
      orderBy: { id: 'asc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(presentEntry),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last.id) : null,
    };
  });
}

const text = (header: string, width: number): Column => ({ header, width, type: 'text' });
const amount = (header: string): Column => ({ header, width: 18, type: 'amount' });
const date = (header: string): Column => ({ header, width: 12, type: 'date' });

/** Company name and NIF, as the title of a worksheet. */
export async function letterhead(tx: TenantTx, dossierId: string): Promise<string[]> {
  const d = await tx.dossier.findFirstOrThrow({
    where: { id: dossierId },
    select: { legalName: true, nif: true, rc: true },
  });
  return [d.legalName, `NIF ${d.nif ?? '-'}   RC ${d.rc ?? '-'}`];
}

const STATUS = { OPEN: 'En préparation', READY: 'Prête', FILED: 'Déposée' } as const;

/** The worksheet to copy from while filling in Jibayatic, with every entry behind it. */
export function exportMonth(
  deps: Deps,
  ctx: TenantContext,
  month: string,
): Answer<typeof api.g50.export> {
  const { dossierId } = inDossier(ctx);
  const start = `${month}-01`;
  if (month > ctx.fiscalDate.slice(0, 7)) throw new AppError('resource.not_found');
  return deps.db.withTenant(ctx, async (tx) => {
    const { detail } = await detailOf(deps, tx, ctx, start);
    const entries = await tx.taxEntry.findMany({
      where: { dossierId, declaredPeriod: toDbDate(start) },
      orderBy: [{ kind: 'asc' }, { id: 'asc' }],
    });
    const state = `${STATUS[detail.status]}${detail.reference ? `, reçu ${detail.reference}` : ''}`;
    const title = [
      ...(await letterhead(tx, dossierId)),
      `G50 ${month.slice(5)}/${month.slice(0, 4)}   ${state}   à déposer avant le ${detail.dueDate.split('-').reverse().join('/')}`,
    ];
    const refused = detail.refused.map((r): Cell[] => [
      null,
      `Non déductible : ${REFUSED[r.reason]}`,
      null,
      r.base,
      r.amount,
      String(r.documents),
    ]);
    const bytes = buildXlsx(
      [
        {
          name: `G50 ${month}`,
          title,
          columns: [
            text('Code', 12),
            text('Ligne', 48),
            { header: 'Taux %', width: 10, type: 'quantity' },
            amount('Base HT'),
            amount('Montant'),
            { header: 'Pièces', width: 10, type: 'integer' },
          ],
          rows: [
            ...detail.lines.map((l): Cell[] => [
              l.officialCode,
              l.labelFr,
              l.rate,
              D(l.base).isZero() ? null : l.base,
              l.amount,
              l.hasEntries ? String(l.documents) : null,
            ]),
            ...refused,
          ],
        },
        {
          name: 'Détail',
          title,
          columns: [
            text('Nature', 22),
            text('Pièce', 22),
            date('Date'),
            date('Fait générateur'),
            text('Tiers', 40),
            text('NIF', 22),
            { header: 'Taux %', width: 10, type: 'quantity' },
            amount('Base HT'),
            amount('Taxe'),
            amount('Retenu'),
            text('Remarque', 34),
          ],
          rows: entries
            .map(presentEntry)
            .map((e): Cell[] => [
              KIND[e.kind],
              e.documentNumber,
              e.documentDate,
              e.taxPointDate,
              e.partnerName,
              e.partnerNif,
              e.rate,
              e.base,
              e.amount,
              e.counted,
              e.nonDeductibleReason
                ? REFUSED[e.nonDeductibleReason]
                : e.isLate
                  ? 'Mois antérieur'
                  : null,
            ]),
          totals: [
            'Total',
            ...Array.from({ length: 8 }, () => null),
            toAmount(sum(entries.map(counted))),
          ],
        },
      ],
      ctx.now,
    );
    return { name: `G50-${month}.xlsx`, mimeType: XLSX_TYPE, bytes };
  });
}

const KIND = {
  TVA_COLLECTED: 'TVA collectée',
  TVA_DEDUCTIBLE: 'TVA déductible',
  TVA_REGULARISATION: 'TVA à reverser',
  STAMP_DUTY: 'Droit de timbre',
  IRG_WITHHELD: 'IRG retenu',
} as const;
const REFUSED = {
  CASH_OVER_LIMIT: 'payé en espèces au-delà du plafond',
  EXEMPT_USE: 'usage exonéré',
  MISSING_IDENTITY: 'identité du fournisseur incomplète',
  PRORATA: 'prorata nul',
  EXPIRED: 'délai de déduction dépassé',
} as const;
