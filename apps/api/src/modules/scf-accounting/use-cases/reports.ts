import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { D, sum, toAmount, ZERO, type Decimal } from '../domain/amounts.js';
import { csvAmount, csvDate, csvFile, csvText } from '../domain/csv.js';
import { entryNumber } from '../domain/calendar.js';
import { bilan, incomeStatement, type AccountBalance } from '../domain/statements.js';
import { addColumns, group, isBalanced, presentRows, sixColumns } from '../domain/trial-balance.js';
import type { ScfDeps } from '../ports.js';
import * as queries from '../report-queries.js';
import * as repo from '../repository.js';
import { accountBalances, rangeOf, type AccountMovements } from './balances.js';
import { cursorOf, lineCursor } from './lettering.js';
import * as present from './present.js';

type Range = { readonly from: string; readonly to: string };

export function getLedger(
  deps: ScfDeps,
  query: z.output<typeof api.accountLedger.get.query>,
  ctx: TenantContext,
): Promise<z.input<typeof api.accountLedger.get.response>> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const account = repo.found((await repo.accountsByCode(tx, c)).get(query.code));
    const { balances } = await accountBalances(tx, c, query, { code: query.code, byPartner: true });
    const mine = balances.filter((b) => !query.partnerId || b.partnerId === query.partnerId);
    const columns = sixColumns(mine.flatMap((b) => b.rows));
    const opening = D(columns.openingDebit).minus(D(columns.openingCredit));
    const rows = await queries.ledgerLines(tx, c, {
      code: query.code,
      from: query.from,
      to: query.to,
      partnerId: query.partnerId,
      after: query.cursor ? decodeCursor(lineCursor, query.cursor) : undefined,
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const names = await present.partnerLookup(
      deps,
      tx,
      page.map((r) => r.partner_id),
    );
    return {
      account: present.accountRef(account),
      opening: toAmount(opening),
      debit: columns.debit,
      credit: columns.credit,
      closing: toAmount(D(columns.closingDebit).minus(D(columns.closingCredit))),
      items: page.map((r) => ({
        ...present.ledgerLine(r, names),
        balance: toAmount(opening.plus(D(r.running))),
      })),
      nextCursor: cursorOf(rows, query.limit),
    };
  });
}

/** A figure may still move: some month is not locked, as a closed one can be reopened, or an operation waits. */
async function isProvisional(tx: TenantTx, c: repo.Company, { from, to }: Range): Promise<boolean> {
  const periods = await repo.findPeriods(tx, c);
  if (periods.some((p) => p.startsOn <= to && p.endsOn >= from && p.status !== 'LOCKED'))
    return true;
  const waiting = await tx.accountingFact.count({
    where: {
      dossierId: c.dossierId,
      status: { in: ['PENDING', 'FAILED'] },
      factDate: { lte: new Date(`${to}T00:00:00Z`) },
    },
  });
  return waiting > 0;
}

/** An account that neither opened nor moved has nothing to say. */
const accountRows = (balances: readonly AccountMovements[]) =>
  balances
    .map((b) => ({ code: b.code, ...sixColumns(b.rows) }))
    .filter(
      (r) => ![r.openingDebit, r.openingCredit, r.debit, r.credit].every((v) => v === '0.0000'),
    );

async function trialBalanceData(tx: TenantTx, c: repo.Company, range: Range) {
  const accounts = await repo.accountsByCode(tx, c);
  const { balances } = await accountBalances(tx, c, range);
  const rows = accountRows(balances);
  const journals = await queries.journalTotals(tx, c, range);
  const totals = addColumns(rows);
  const byJournal = {
    debit: toAmount(sum(journals.map((j) => j.debit))),
    credit: toAmount(sum(journals.map((j) => j.credit))),
  };
  const balanced =
    isBalanced(totals) && totals.debit === byJournal.debit && totals.credit === byJournal.credit;
  return { accounts, rows, totals, journals: byJournal, balanced };
}

export function getTrialBalance(
  deps: ScfDeps,
  query: z.output<typeof api.trialBalance.get.query>,
  ctx: TenantContext,
): Promise<z.input<typeof api.trialBalance.get.response>> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const { accounts, rows, ...rest } = await trialBalanceData(tx, c, query);
    return {
      rows: presentRows(rows, accounts, query.level),
      ...rest,
      provisional: await isProvisional(tx, c, query),
    };
  });
}

export function getPartnerBalance(
  deps: ScfDeps,
  query: z.output<typeof api.trialBalance.partners.query>,
  ctx: TenantContext,
): Promise<z.input<typeof api.trialBalance.partners.response>> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const { balances } = await accountBalances(tx, c, query, { code: query.code, byPartner: true });
    const names = await present.partnerLookup(
      deps,
      tx,
      balances.map((b) => b.partnerId),
    );
    const rows = group(balances, (b) => b.partnerId ?? '').map(([id, members]) => ({
      partner: names(id || null),
      ...sixColumns(members.flatMap((m) => m.rows)),
    }));
    rows.sort((a, b) => (a.partner?.name ?? '').localeCompare(b.partner?.name ?? '', 'fr'));
    return { rows, totals: addColumns(rows) };
  });
}

// Bilan and compte de résultat --------------------------------------------------------

const toBalances = (balances: readonly AccountMovements[]): AccountBalance[] =>
  balances.map(({ code, partnerId, net }) => ({ code, partnerId, net }));

export function getStatements(
  deps: ScfDeps,
  query: z.output<typeof api.financialStatements.get.query>,
  ctx: TenantContext,
): Promise<z.input<typeof api.financialStatements.get.response>> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const years = await repo.findYears(tx, c);
    const year = repo.found(years.find((y) => y.id === query.yearId));
    const range = { from: year.startsOn, to: query.asOf ?? year.endsOn };
    const before = years.filter((y) => y.startsOn < year.startsOn).at(-1);
    const read = async (r: Range) =>
      toBalances((await accountBalances(tx, c, r, { byPartner: true })).balances);
    const now = await read(range);
    const previous = before ? await read({ from: before.startsOn, to: before.endsOn }) : null;
    const company = repo.found(
      await tx.dossier.findFirst({
        where: { id: c.dossierId },
        select: { legalName: true, legalNameAr: true, nif: true, rc: true, address: true },
      }),
    );
    return {
      company,
      startsOn: range.from,
      asOf: range.to,
      previousAsOf: before?.endsOn ?? null,
      provisional: await isProvisional(tx, c, range),
      ...bilan(now, previous),
      income: incomeStatement(now, previous),
    };
  });
}

// Controls ----------------------------------------------------------------------------

type Control = z.input<typeof api.accountingControl>;

/** Decree 09-110, article 12: what must agree, checked by the software and shown. */
export function getControls(
  deps: ScfDeps,
  asOf: string,
  ctx: TenantContext,
): Promise<z.input<typeof api.accountingControls.get.response>> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const year = await repo.yearOn(tx, c, asOf);
    const range = { from: year.startsOn, to: asOf };
    const trial = await trialBalanceData(tx, c, range);
    const { balances } = await accountBalances(tx, c, range);
    const total = (...prefixes: string[]) =>
      balances
        .filter((b) => prefixes.some((p) => b.code.startsWith(p)))
        .reduce((t, b) => t.plus(b.net), ZERO);

    const compare = (
      key: Control['key'],
      accounting: Decimal,
      expected: string | null | undefined,
      more: {
        accountCode?: string | null;
        detail?: string;
        gap?: Control['status'];
        /** A gap no larger than this comes from rounding to the centime. */
        rounding?: Decimal;
      } = {},
    ): Control => {
      const difference = expected == null ? null : accounting.minus(D(expected));
      return {
        key,
        status: !difference
          ? 'UNAVAILABLE'
          : difference.abs().lte(more.rounding ?? ZERO)
            ? 'OK'
            : (more.gap ?? 'ERROR'),
        accounting: toAmount(accounting),
        expected: expected == null ? null : toAmount(expected),
        difference: difference ? toAmount(difference) : null,
        accountCode: more.accountCode ?? null,
        detail: more.detail ?? null,
      };
    };
    const count = (key: Control['key'], n: number, status: Control['status']): Control => ({
      key,
      status: n === 0 ? 'OK' : status,
      accounting: String(n),
      expected: '0',
      difference: null,
      accountCode: null,
      detail: null,
    });
    const until = { lte: new Date(`${asOf}T00:00:00Z`) };
    const waiting = await tx.accountingFact.count({
      where: { dossierId: c.dossierId, status: { in: ['PENDING', 'FAILED'] }, factDate: until },
    });
    const drafts = await tx.journalEntry.count({
      where: { dossierId: c.dossierId, status: 'DRAFT', entryDate: until },
    });
    const wages = await queries.wagesPaidAsExpense(tx, c, range);
    const rounding = await queries.stockRounding(tx, c, asOf);
    const { customers, suppliers, stockValue } = deps.subLedgers;
    // Deposits on packaging, and invoices to come, are not in the clients' ledger.
    const receivable = total('411', '413', '416', '4191');
    const payable = total('401', '403', '4091').negated();
    return {
      asOf,
      items: [
        compare('ENTRIES_BALANCED', D(trial.totals.debit), trial.totals.credit),
        compare('LEDGER_EQUALS_JOURNALS', D(trial.totals.debit), trial.journals.debit),
        count('WAITING_FACTS', waiting, 'WARNING'),
        count('DRAFTS', drafts, 'WARNING'),
        compare('CUSTOMERS', receivable, await customers?.(tx, c, asOf), { accountCode: '411' }),
        compare('SUPPLIERS', payable, await suppliers?.(tx, c, asOf), { accountCode: '401' }),
        compare('STOCK', total('30'), await stockValue?.(tx, c, asOf), {
          accountCode: '30',
          rounding: rounding.stock,
        }),
        ...(await treasuryControls(deps, tx, c, asOf, balances, compare)),
        compare('GOODS_IN_TRANSIT', total('38'), '0', {
          accountCode: '380',
          gap: 'WARNING',
          rounding: rounding.transit,
        }),
        compare('SUSPENSE', total('47'), '0', { accountCode: '471', gap: 'WARNING' }),
        compare('TRANSFERS', total('58'), '0', { accountCode: '581', gap: 'WARNING' }),
        ...(wages
          ? [compare('WAGES_AS_EXPENSE', D(wages), '0', { accountCode: '631', gap: 'WARNING' })]
          : []),
      ],
    };
  });
}

async function treasuryControls(
  deps: ScfDeps,
  tx: TenantTx,
  c: DossierContext,
  asOf: string,
  balances: readonly AccountMovements[],
  compare: (
    key: 'TREASURY',
    accounting: Decimal,
    expected: string | null | undefined,
    more: { accountCode?: string | null; detail?: string },
  ) => Control,
): Promise<Control[]> {
  const cash = await deps.subLedgers.treasury?.(tx, c, asOf);
  if (!cash) return [compare('TREASURY', ZERO, null, {})];
  const { treasury } = await repo.loadBook(tx, c);
  return cash.map((row) => {
    const code = treasury.get(row.accountId)?.code ?? null;
    const balance = balances.find((b) => b.code === code)?.net ?? ZERO;
    return compare('TREASURY', balance, row.balance, { accountCode: code, detail: row.name });
  });
}

// Files -------------------------------------------------------------------------------

const HEADERS = {
  fr: {
    journal: 'Journal',
    number: 'N° écriture',
    date: 'Date',
    documentDate: 'Date de la pièce',
    reference: 'Pièce',
    account: 'Compte',
    accountName: 'Intitulé',
    partnerCode: 'Code tiers',
    partner: 'Tiers',
    label: 'Libellé',
    debit: 'Débit',
    credit: 'Crédit',
    dueDate: 'Échéance',
    letter: 'Lettrage',
    openingDebit: 'Ouverture débit',
    openingCredit: 'Ouverture crédit',
    closingDebit: 'Solde débiteur',
    closingCredit: 'Solde créditeur',
    month: 'Mois',
    entries: 'Écritures',
    total: 'Total',
  },
  ar: {
    journal: 'اليومية',
    number: 'رقم القيد',
    date: 'التاريخ',
    documentDate: 'تاريخ الوثيقة',
    reference: 'الوثيقة',
    account: 'الحساب',
    accountName: 'التسمية',
    partnerCode: 'رمز الطرف',
    partner: 'الطرف',
    label: 'البيان',
    debit: 'مدين',
    credit: 'دائن',
    dueDate: 'الاستحقاق',
    letter: 'المطابقة',
    openingDebit: 'افتتاح مدين',
    openingCredit: 'افتتاح دائن',
    closingDebit: 'رصيد مدين',
    closingCredit: 'رصيد دائن',
    month: 'الشهر',
    entries: 'القيود',
    total: 'المجموع',
  },
} as const;

export function exportFile(
  deps: ScfDeps,
  kind: z.output<typeof api.exportKind>,
  range: Range,
  ctx: TenantContext,
) {
  const c = inDossier(ctx);
  const h = HEADERS[ctx.identity.locale === 'ar' ? 'ar' : 'fr'];
  return deps.db.withTenant(ctx, async (tx) => {
    const { nif } = repo.found(
      await tx.dossier.findFirst({ where: { id: c.dossierId }, select: { nif: true } }),
    );
    await rangeOf(tx, c, range);
    return {
      fileName: `${nif}-${kind}-${range.from}-${range.to}.csv`,
      content: csvFile(await exportRows(deps, tx, c, kind, range, h)),
    };
  });
}

async function exportRows(
  deps: ScfDeps,
  tx: TenantTx,
  c: DossierContext,
  kind: z.output<typeof api.exportKind>,
  range: Range,
  h: (typeof HEADERS)['fr' | 'ar'],
): Promise<string[][]> {
  if (kind === 'journal-totals') {
    const rows = await queries.journalTotals(tx, c, range);
    return [
      [h.month, h.journal, h.entries, h.debit, h.credit],
      ...rows.map((r) => [
        r.month,
        r.code,
        r.entries.toString(),
        csvAmount(r.debit),
        csvAmount(r.credit),
      ]),
    ];
  }
  if (kind === 'trial-balance') {
    const { rows, accounts, totals } = await trialBalanceData(tx, c, range);
    const cells = (r: Omit<(typeof rows)[number], 'code'>) =>
      [r.openingDebit, r.openingCredit, r.debit, r.credit, r.closingDebit, r.closingCredit].map(
        csvAmount,
      );
    return [
      [
        h.account,
        h.accountName,
        h.openingDebit,
        h.openingCredit,
        h.debit,
        h.credit,
        h.closingDebit,
        h.closingCredit,
      ],
      ...rows.map((r) => [r.code, csvText(accounts.get(r.code)?.nameFr ?? ''), ...cells(r)]),
      ['', h.total, ...cells(totals)],
    ];
  }
  const lines = await queries.exportLines(tx, c, range, kind === 'entries' ? 'JOURNAL' : 'ACCOUNT');
  const names = await present.partnerLookup(
    deps,
    tx,
    lines.map((l) => l.partner_id),
  );
  return [
    [
      h.journal,
      h.number,
      h.date,
      h.documentDate,
      h.reference,
      h.account,
      h.accountName,
      h.partnerCode,
      h.partner,
      h.label,
      h.debit,
      h.credit,
      h.dueDate,
      h.letter,
    ],
    ...lines.map((l) => {
      const partner = names(l.partner_id);
      return [
        l.journal_code,
        entryNumber(l.journal_code, l.period_start, l.entry_no),
        csvDate(l.entry_date),
        csvDate(l.document_date),
        csvText(l.reference),
        l.code,
        csvText(l.name_fr),
        csvText(partner?.code ?? null),
        csvText(partner?.name ?? null),
        csvText(l.label),
        csvAmount(l.debit),
        csvAmount(l.credit),
        csvDate(l.due_date),
        l.letter ?? '',
      ];
    }),
  ];
}

// The accountant's portal -------------------------------------------------------------

export function getPortal(
  deps: ScfDeps,
  ctx: TenantContext,
): Promise<z.input<typeof api.accountantPortal.get.response>> {
  const mine = [...ctx.identity.dossiers]
    .filter(([, held]) => held.has('accounting.portal.read') && held.has('accounting.entry.read'))
    .map(([dossierId]) => ({ tenantId: ctx.tenantId, dossierId }));
  if (mine.length === 0) throw new AppError('resource.not_found');
  return deps.db.withTenant(ctx, async (tx) => {
    const companies = [];
    for (const c of mine) companies.push(await portalCard(tx, c, ctx.fiscalDate));
    return { companies };
  });
}

async function portalCard(tx: TenantTx, c: repo.Company, today: string) {
  const years = await repo.findYears(tx, c);
  const year = years.find((y) => y.startsOn <= today && today <= y.endsOn) ?? years.at(-1);
  const where = { dossierId: c.dossierId };
  const counts = {
    waiting: await tx.accountingFact.count({ where: { ...where, status: 'PENDING' } }),
    failed: await tx.accountingFact.count({ where: { ...where, status: 'FAILED' } }),
    drafts: await tx.journalEntry.count({ where: { ...where, status: 'DRAFT' } }),
  };
  const zero = toAmount(ZERO);
  if (!year) {
    return {
      dossierId: c.dossierId,
      ready: false,
      yearLabel: null,
      periods: [],
      lastEntryDate: null,
      ...counts,
      sales: zero,
      result: zero,
    };
  }
  const { balances, result } = await accountBalances(tx, c, {
    from: year.startsOn,
    to: year.endsOn,
  });
  const last = await tx.journalEntry.aggregate({
    where: { ...where, status: 'POSTED' },
    _max: { entryDate: true },
  });
  const sales = balances.filter((b) => b.code.startsWith('70')).map((b) => b.net.negated());
  return {
    dossierId: c.dossierId,
    ready: true,
    yearLabel: year.label,
    periods: (await repo.findPeriods(tx, c))
      .filter((p) => p.fiscalYearId === year.id)
      .map(({ startsOn, status }) => ({ startsOn, status })),
    lastEntryDate: last._max.entryDate?.toISOString().slice(0, 10) ?? null,
    ...counts,
    sales: toAmount(sum(sales)),
    result: toAmount(result),
  };
}
