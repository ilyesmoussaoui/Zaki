import { api, type ResponseOf } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import {
  add,
  isNegative,
  isPositive,
  isZero,
  multiply,
  negate,
  round,
  subtract,
  sum,
} from '../src/decimal.js';
import { SAMPLE_CHART, SAMPLE_RULES } from './accounting-chart.js';
import { found, matches, nothing, uuid, type MockArea } from './kit.js';
import { CLIENTS, sampleStamp, TODAY } from './world.js';

/**
 * A year of books for the sample company. Every report below is computed from the same lines,
 * so the balance, the ledger and the statements of the sample agree as the real ones do.
 */
type Side = readonly [code: string, debit: string, credit: string, partner?: Partner | null];
type Entry = api.JournalEntry;
type Line = Entry['lines'][number];
type Partner = NonNullable<Line['partner']>;
type Account = api.GlAccount;
const ZERO = '0.0000';
const YEAR = TODAY.slice(0, 4);
const pad = (value: number, size = 2) => String(value).padStart(size, '0');
const lastDay = (month: number) => new Date(Date.UTC(Number(YEAR), month, 0)).getUTCDate();
const date = (month: number, dayOfMonth: number) =>
  `${YEAR}-${pad(month)}-${pad(Math.min(dayOfMonth, lastDay(month)))}`;
const THIS_MONTH = Number(TODAY.slice(5, 7));

function build() {
  // Chart ---------------------------------------------------------------------------
  const extra: typeof SAMPLE_CHART = [
    ['512001', 'BNA Oued Smar', 'البنك الوطني، وادي السمار'],
    ['531001', 'Caisse 1', 'الصندوق 1'],
    ['531002', 'Caisse Blida', 'صندوق البليدة'],
  ];
  const codes = [...SAMPLE_CHART, ...extra].map(([code]) => code);
  const accounts: Account[] = [...SAMPLE_CHART, ...extra]
    .map(([code, nameFr, nameAr]): Account => ({
      id: uuid(),
      code,
      nameFr,
      nameAr,
      type: 'ASSET',
      isPostable: !codes.some((o) => o !== code && o.startsWith(code)),
      isReconcilable: /^4(0|1|21|467)/.test(code),
      needsPartner: /^4[01]/.test(code),
      treasuryAccountId: /^(512|531)\d/.test(code) ? uuid() : null,
      archived: false,
      used: false,
      version: 1,
    }))
    .sort((a, b) => (a.code < b.code ? -1 : 1));
  const account = (code: string) => found(accounts.find((item) => item.code === code));
  const ref = ({ id, code, nameFr, nameAr }: Account): api.AccountRef => ({
    id,
    code,
    nameFr,
    nameAr,
  });

  const journal = (
    code: string,
    kind: api.Journal['kind'],
    nameFr: string,
    nameAr: string,
  ): api.Journal => ({ id: uuid(), code, kind, nameFr, nameAr });
  const journals = [
    journal('ACH', 'PURCHASES', 'Achats', 'المشتريات'),
    journal('AN', 'OPENING', 'À nouveaux', 'أرصدة الافتتاح'),
    journal('BNQ', 'BANK', 'Banque', 'البنك'),
    journal('CAI', 'CASH', 'Caisse', 'الصندوق'),
    journal('OD', 'OD', 'Opérations diverses', 'عمليات مختلفة'),
    journal('PAI', 'PAYROLL', 'Paie', 'الأجور'),
    journal('STK', 'OD', 'Stocks', 'المخزونات'),
    journal('VTE', 'SALES', 'Ventes', 'المبيعات'),
  ];

  // Years ---------------------------------------------------------------------------
  const year = {
    id: uuid(),
    label: YEAR,
    startsOn: `${YEAR}-01-01`,
    endsOn: `${YEAR}-12-31`,
    status: 'OPEN' as api.PeriodStatus,
    closedAt: null as string | null,
    version: 1,
  };
  const periods = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const locked = month < THIS_MONTH - 2;
    return {
      id: uuid(),
      periodNo: month,
      startsOn: date(month, 1),
      endsOn: date(month, 31),
      status: (locked
        ? 'LOCKED'
        : month === THIS_MONTH - 2
          ? 'CLOSED'
          : 'OPEN') as api.PeriodStatus,
      lockedAt: locked ? `${date(month, 28)}T15:42:00.000Z` : null,
      lockedBy: locked ? 'Nadia Ouali' : null,
      recordHash: locked
        ? Array.from({ length: 8 }, (__, part) =>
            ((month * 2654435761 + part * 40503 * month) >>> 0).toString(16).padStart(8, '0'),
          ).join('')
        : null,
      version: 1,
    };
  });
  const periodOf = (on: string) => {
    const period = periods.find(({ startsOn, endsOn }) => startsOn <= on && on <= endsOn);
    if (!period) throw new MockProblem('accounting.period_missing');
    return period;
  };

  // Entries -------------------------------------------------------------------------
  const partner = (code: string, name: string): Partner => ({ id: uuid(), code, name });
  const customers: Partner[] = CLIENTS.slice(0, 5).map(({ id, code, legalName }) => ({
    id,
    code,
    name: legalName,
  }));
  const suppliers = [
    partner('F00001', 'SPA Moulins du Hodna'),
    partner('F00002', 'SARL Limonaderie Djurdjura'),
    partner('F00003', 'EURL Conserverie Amour'),
  ];
  const entries: Entry[] = [];
  let built = false;
  const letters = new Map<string, { id: string; partial: boolean }>();
  const counters = new Map<string, number>();
  const total = (lines: readonly { debit: string }[]) => sum(lines.map(({ debit }) => debit));

  interface Fact {
    journalCode: string;
    on: string;
    label: string;
    reference: string;
    source: api.PostingSource;
    sides: readonly Side[];
  }

  const numberFor = (journalCode: string, on: string) => {
    const key = `${journalCode}-${on.slice(0, 7)}`;
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    return `${key}-${pad(next, 6)}`;
  };
  function entry(
    journalCode: string,
    on: string,
    label: string,
    sides: readonly Side[],
    {
      reference = null,
      source = 'MANUAL',
      draft = false,
    }: { reference?: string | null; source?: api.PostingSource; draft?: boolean } = {},
  ): Entry {
    const lines = sides
      .filter(([, debit, credit]) => !isZero(debit) || !isZero(credit))
      .map(([code, debit, credit, who], index): Line => {
        const target = account(code);
        target.used = true;
        return {
          id: uuid(),
          lineNo: index + 1,
          account: ref(target),
          partner: who ?? null,
          label: null,
          debit: sum([debit]),
          credit: sum([credit]),
          dueDate: null,
          letter: null,
        };
      });
    const created: Entry = {
      id: uuid(),
      journalId: found(journals.find(({ code }) => code === journalCode)).id,
      journalCode,
      status: draft ? 'DRAFT' : 'POSTED',
      // Numbered below, once all are in the order of their dates.
      number: draft || !built ? null : numberFor(journalCode, on),
      date: on,
      documentDate: null,
      reference,
      label,
      source,
      sourceId: source === 'MANUAL' ? null : uuid(),
      total: total(lines),
      lines,
      reverses: null,
      reversedBy: null,
      periodStatus: 'OPEN',
      createdBy: source === 'MANUAL' ? 'Nadia Ouali' : null,
      postedAt: draft ? null : `${on}T17:20:00.000Z`,
      version: 1,
    };
    entries.push(created);
    return created;
  }

  let letterCount = 0;
  function letter(lines: readonly Line[], partial = false) {
    const at = letterCount++;
    const code = String.fromCharCode(65 + Math.floor(at / 26), 65 + (at % 26));
    const group = { id: uuid(), partial };
    for (const line of lines) {
      line.letter = code;
      letters.set(line.id, group);
    }
    return { ...group, code };
  }
  const lineOn = (of: Entry, code: string) =>
    found(of.lines.find((line) => line.account.code === code));

  const sale = (on: string, reference: string, who: Partner, ht: string): Fact => {
    const tva = round(multiply(ht, '0.19'), 2);
    return {
      label: `Facture ${reference} ${who.name}`,
      sides: [
        ['411', add(ht, tva), '0', who],
        ['700', '0', ht],
        ['44571', '0', tva],
      ],
      on,
      reference,
      source: 'SALES_DOCUMENT',
      journalCode: 'VTE',
    };
  };
  const post = (fact: Fact) => entry(fact.journalCode, fact.on, fact.label, fact.sides, fact);

  // The opening balances, from the year before.
  const opening: Side[] = [
    ['2182', '6400000', '0'],
    ['2183', '780000', '0'],
    ['2818', '0', '2560000'],
    ['30', '11850000', '0'],
    ['411', '2142000', '0', customers[0] ?? null],
    ['411', '928200', '0', customers[1] ?? null],
    ['44566', '418000', '0'],
    ['512001', '4260000', '0'],
    ['531001', '365000', '0'],
    ['101', '0', '10000000'],
    ['106', '0', '3480000'],
    ['164', '0', '3200000'],
    ['401', '0', '3927000', suppliers[0] ?? null],
    ['431', '0', '212400'],
  ];
  const known = codes;
  const usable = opening.filter(([code]) => known.includes(code) && account(code).isPostable);
  const gap = subtract(
    sum(usable.map(([, debit]) => debit)),
    sum(usable.map(([, , credit]) => credit)),
  );
  entry('AN', date(1, 1), `À nouveaux ${YEAR}`, [...usable, ['120', '0', gap]], {
    source: 'OPENING',
  });

  const waiting: api.AccountingFact[] = [];
  const planned = new Map<string, Fact>();
  const wait = (fact: Fact, problem: api.AccountingFact['problem'] = null) => {
    const id = uuid();
    planned.set(id, fact);
    waiting.push({
      id,
      source: fact.source,
      sourceId: uuid(),
      date: fact.on,
      reference: fact.reference,
      label: fact.label,
      status: problem ? 'FAILED' : 'PENDING',
      problem,
      reason: null,
      entryId: null,
    });
  };

  let invoice = 0;
  for (let month = 1; month <= THIS_MONTH; month += 1) {
    const isNow = month === THIS_MONTH;
    const season = [92, 88, 121, 134, 97, 90, 84, 79, 95, 102, 108, 112][month - 1] ?? 100;
    const sold: string[] = [];
    for (const part of [0, 1]) {
      customers.forEach((who, index) => {
        invoice += 1;
        const on = date(month, 3 + index * 2 + part * 13);
        const ht = `${(148_000 + index * 41_300 + part * 27_450) * season}`.replace(
          /(\d\d)$/,
          '.$1',
        );
        const fact = sale(on, `FAC-${YEAR}-${pad(invoice, 5)}`, who, ht);
        if (isNow && part === 1 && index > 1) {
          if (index === 2) wait(fact, { code: 'accounting.source_unbalanced', params: {} });
          else wait(fact);
          return;
        }
        sold.push(ht);
        const bill = post(fact);
        const due = lineOn(bill, '411');
        due.dueDate = date(Math.min(12, month + 1), Number(on.slice(8)));
        // Paid the month after, by transfer or in cash with its stamp duty.
        if (month >= THIS_MONTH - (index % 2)) return;
        const paidOn = date(month + 1, Number(on.slice(8)) - 2);
        const cash = index === 3;
        const duty = cash ? sampleStamp(due.debit) : ZERO;
        const paid = entry(
          cash ? 'CAI' : 'BNQ',
          paidOn,
          `Règlement ${fact.reference} ${who.name}`,
          [
            [cash ? '531001' : '512001', add(due.debit, duty), '0'],
            ['411', '0', due.debit, who],
            ['44575', '0', duty],
          ],
          { reference: fact.reference, source: 'TREASURY_TRANSACTION' },
        );
        if (month < THIS_MONTH - 2) letter([due, lineOn(paid, '411')]);
      });
    }
    const revenue = sum(sold);
    const cost = round(multiply(revenue, '0.55'), 2);
    suppliers.forEach((who, index) => {
      const reference = `${['MH', 'LD', 'CA'][index]}-${pad(month)}${pad(214 + month * 7 + index, 4)}`;
      const ht = round(multiply(cost, ['0.52', '0.31', '0.2'][index] ?? '0'), 2);
      const tva = round(multiply(ht, '0.19'), 2);
      const on = date(month, 5 + index * 6);
      const bill = entry(
        'ACH',
        on,
        `Facture ${reference} ${who.name}`,
        [
          ['380', ht, '0'],
          ['44566', tva, '0'],
          ['401', '0', add(ht, tva), who],
        ],
        { reference, source: 'PURCHASE_DOCUMENT' },
      );
      if (!(isNow && index === 2)) {
        entry(
          'STK',
          on,
          `Réception ${reference}`,
          [
            ['30', ht, '0'],
            ['380', '0', ht],
          ],
          { reference: `BR-${reference}`, source: 'STOCK_OPERATION' },
        );
      }
      if (month >= THIS_MONTH) return;
      const paid = entry(
        'BNQ',
        date(month + 1, 4 + index * 6),
        `Règlement ${reference} ${who.name}`,
        [
          ['401', add(ht, tva), '0', who],
          ['512001', '0', add(ht, tva)],
        ],
        { reference, source: 'TREASURY_TRANSACTION' },
      );
      if (month < THIS_MONTH - 2) letter([lineOn(bill, '401'), lineOn(paid, '401')]);
    });
    entry(
      'STK',
      isNow ? TODAY : date(month, 31),
      'Coût des marchandises vendues',
      [
        ['600', cost, '0'],
        ['30', '0', cost],
      ],
      { reference: `SO-${YEAR}-${pad(month)}`, source: 'STOCK_OPERATION' },
    );
    for (const [code, amount, label] of [
      ['613', '180000', 'Loyer du dépôt'],
      ['624', '96400', 'Transport'],
      ['626', '14280', 'Téléphone et internet'],
    ] as const) {
      entry(
        'BNQ',
        date(month, 8),
        label,
        [
          [code, amount, '0'],
          ['512001', '0', amount],
        ],
        { reference: `DEP-${pad(month)}${code}`, source: 'TREASURY_TRANSACTION' },
      );
    }
    if (isNow) continue;
    // The G50 of the month, and its payment.
    const inMonth = entries.filter(({ date: on }) => on.startsWith(`${YEAR}-${pad(month)}`));
    const taxOn = (code: string) =>
      inMonth
        .flatMap(({ lines }) => lines)
        .filter((line) => line.account.code === code)
        .reduce((left, line) => add(left, subtract(line.credit, line.debit)), ZERO);
    const collected = taxOn('44571');
    const deductible = negate(taxOn('44566'));
    const due = subtract(collected, deductible);
    entry(
      'OD',
      date(month, 31),
      `Déclaration G50 ${pad(month)}/${YEAR}`,
      [
        ['44571', collected, '0'],
        ['44566', '0', deductible],
        ['4455', isNegative(due) ? negate(due) : '0', isNegative(due) ? '0' : due],
      ],
      { reference: `G50-${YEAR}-${pad(month)}`, source: 'TAX_FILING' },
    );
    if (isPositive(due)) {
      entry(
        'BNQ',
        date(month + 1, 18),
        `Paiement G50 ${pad(month)}/${YEAR}`,
        [
          ['4455', due, '0'],
          ['512001', '0', due],
        ],
        { reference: `G50-${YEAR}-${pad(month)}`, source: 'TREASURY_TRANSACTION' },
      );
    }
    entry(
      'PAI',
      date(month, 28),
      `Paie ${pad(month)}/${YEAR}`,
      [
        ['631', '486000', '0'],
        ['6351', '126360', '0'],
        ['421', '0', '396320.50'],
        ['431', '0', '170100'],
        ['4421', '0', '45939.50'],
      ],
      { reference: `PAIE-${YEAR}-${pad(month)}`, source: 'PAYROLL_RUN' },
    );
    entry(
      'BNQ',
      date(month, 29),
      `Virement des salaires ${pad(month)}/${YEAR}`,
      [
        ['421', '396320.50', '0'],
        ['512001', '0', '396320.50'],
      ],
      { reference: `VIR-${YEAR}-${pad(month)}`, source: 'TREASURY_TRANSACTION' },
    );
    entry('OD', date(month, 31), `Dotation aux amortissements ${pad(month)}/${YEAR}`, [
      ['681', '106666.67', '0'],
      ['2818', '0', '106666.67'],
    ]);
  }
  wait({
    journalCode: 'CAI',
    on: TODAY,
    reference: 'DEP-0412',
    label: 'Carburant, camion 2',
    source: 'TREASURY_TRANSACTION',
    sides: [
      ['624', '8400', '0'],
      ['531001', '0', '8400'],
    ],
  });
  entry(
    'OD',
    TODAY,
    'Assurance de la flotte, quote-part de décembre',
    [
      ['616', '64200', '0'],
      ['401', '0', '64200', suppliers[1] ?? null],
    ],
    { draft: true, reference: 'POL-7741' },
  );
  entry('BNQ', date(THIS_MONTH, 11), 'Versement non identifié', [
    ['512001', '46500', '0'],
    ['471', '0', '46500'],
  ]);
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const item of entries) {
    if (item.status === 'POSTED') item.number = numberFor(item.journalCode, item.date);
  }
  built = true;
  return {
    accounts,
    account,
    ref,
    journals,
    year,
    periods,
    periodOf,
    entries,
    letters,
    letter,
    customers,
    suppliers,
    waiting,
    planned,
    entry,
    numberFor,
  };
}
type World = ReturnType<typeof build>;
type Flat = Line & { entry: Entry };

// Reports ----------------------------------------------------------------------------

const posted = (world: World, from: string, to: string, prefix = ''): Flat[] =>
  world.entries
    .filter((item) => item.status === 'POSTED' && item.date >= from && item.date <= to)
    .flatMap((item) => item.lines.map((line) => ({ ...line, entry: item })))
    .filter((line) => line.account.code.startsWith(prefix))
    .sort((a, b) =>
      a.entry.date === b.entry.date
        ? (a.entry.number ?? '').localeCompare(b.entry.number ?? '')
        : a.entry.date < b.entry.date
          ? -1
          : 1,
    );
const net = (lines: readonly { debit: string; credit: string }[]) =>
  subtract(sum(lines.map(({ debit }) => debit)), sum(lines.map(({ credit }) => credit)));
const split = (value: string) => ({
  debit: isPositive(value) ? value : ZERO,
  credit: isNegative(value) ? negate(value) : ZERO,
});

/** Opening is the AN journal and what came before `from` in the year. */
function sixColumns(lines: readonly Flat[], from: string) {
  const isOpening = ({ entry }: Flat) => entry.date < from || entry.journalCode === 'AN';
  const opening = split(net(lines.filter(isOpening)));
  const moves = lines.filter((line) => !isOpening(line));
  const closing = split(net(lines));
  return {
    openingDebit: opening.debit,
    openingCredit: opening.credit,
    debit: sum(moves.map(({ debit }) => debit)),
    credit: sum(moves.map(({ credit }) => credit)),
    closingDebit: closing.debit,
    closingCredit: closing.credit,
  };
}
type Six = ReturnType<typeof sixColumns>;
const SIX = [
  'openingDebit',
  'openingCredit',
  'debit',
  'credit',
  'closingDebit',
  'closingCredit',
] as const;
const addSix = (rows: readonly Six[]): Six =>
  Object.fromEntries(SIX.map((key) => [key, sum(rows.map((row) => row[key]))])) as Six;

const PLACES: readonly (readonly [string, readonly string[]])[] = [
  ['A.LONG_TERM', []],
  ['A.INTANGIBLE', ['20', '280']],
  ['A.LAND', ['211', '212']],
  ['A.BUILDINGS', ['213', '2813']],
  ['A.OTHER_TANGIBLE', ['215', '218', '2815', '2818']],
  ['A.LOANS', ['27']],
  ['A.TOTAL_LONG_TERM', ['2']],
  ['A.CURRENT', []],
  ['A.STOCKS', ['3']],
  ['A.CUSTOMERS', ['411+', '416']],
  ['A.OTHER_DEBTORS', ['409', '46']],
  ['A.TAXES', ['445+', '444+']],
  ['A.CASH', ['51+', '53', '58']],
  ['A.TOTAL_CURRENT', ['3', '411+', '416', '409', '46', '445+', '444+', '51+', '53', '58']],
  ['A.TOTAL', ['2', '3', '411+', '416', '409', '46', '445+', '444+', '51+', '53', '58']],
];
const EQUITY = ['101', '106', '6', '7', '11', '12'];
const DEBTS = ['401', '408', '442', '445-', '444-', '447', '42', '43', '411-', '419', '47', '51-'];
const OWED: readonly (readonly [string, readonly string[]])[] = [
  ['L.EQUITY', []],
  ['L.CAPITAL', ['101']],
  ['L.RESERVES', ['106']],
  ['L.RESULT', ['6', '7']],
  ['L.RETAINED', ['11', '12']],
  ['L.TOTAL_EQUITY', EQUITY],
  ['L.LONG_TERM', []],
  ['L.LOANS', ['16']],
  ['L.PROVISIONS', ['13', '15']],
  ['L.TOTAL_LONG_TERM', ['16', '13', '15']],
  ['L.CURRENT', []],
  ['L.SUPPLIERS', ['401', '408']],
  ['L.TAXES', ['442', '445-', '444-', '447']],
  ['L.OTHER_DEBTS', ['42', '43', '411-', '419', '47']],
  ['L.CASH', ['51-']],
  ['L.TOTAL_CURRENT', DEBTS],
  ['L.TOTAL', [...EQUITY, '16', '13', '15', ...DEBTS]],
];
const INCOME: readonly (readonly [string, readonly string[], 1 | -1])[] = [
  ['T.SALES', ['70'], -1],
  ['T.STOCK_CHANGE', ['72'], -1],
  ['T.CAPITALISED', ['73'], -1],
  ['T.SUBSIDIES', ['74'], -1],
  ['T.I', ['70', '72', '73', '74'], -1],
  ['T.PURCHASES', ['60'], 1],
  ['T.SERVICES', ['61', '62'], 1],
  ['T.II', ['60', '61', '62'], 1],
  ['T.III', ['70', '72', '73', '74', '60', '61', '62'], -1],
  ['T.STAFF', ['63'], 1],
  ['T.TAXES', ['64'], 1],
  ['T.IV', ['70', '72', '73', '74', '60', '61', '62', '63', '64'], -1],
  ['T.OTHER_INCOME', ['75'], -1],
  ['T.OTHER_EXPENSES', ['65'], 1],
  ['T.DEPRECIATION', ['68'], 1],
  ['T.REVERSALS', ['78'], -1],
  ['T.V', ['70', '72', '73', '74', '75', '78', '60', '61', '62', '63', '64', '65', '68'], -1],
  ['T.FINANCIAL_INCOME', ['76'], -1],
  ['T.FINANCIAL_EXPENSES', ['66'], 1],
  ['T.VI', ['76', '66'], -1],
  ['T.VII', ['7', '6'], -1],
  ['T.TAX_DUE', ['695', '698'], 1],
  ['T.TAX_DEFERRED', ['692', '693'], 1],
  ['T.TOTAL_INCOME', ['7'], -1],
  ['T.TOTAL_EXPENSES', ['6'], 1],
  ['T.VIII', ['7', '6'], -1],
  ['T.EXTRAORDINARY_INCOME', ['77'], -1],
  ['T.EXTRAORDINARY_EXPENSES', ['67'], 1],
  ['T.IX', ['77', '67'], -1],
  ['T.X', ['7', '6'], -1],
];
const levelOf = (key: string, prefixes: readonly string[]): api.FinancialLine['level'] =>
  prefixes.length === 0
    ? 'HEADING'
    : /^([AL]\.TOTAL|T\.X)$/.test(key)
      ? 'TOTAL'
      : /TOTAL|^T\.[IVX]+$/.test(key)
        ? 'SUBTOTAL'
        : 'LINE';

function statements(world: World, asOf: string) {
  const balances = (lines: readonly Flat[]) => {
    const byCode = new Map<string, Flat[]>();
    for (const line of lines) {
      // Clients one by one: one who paid too much is a debt.
      const key = `${line.account.code} ${line.partner?.id ?? ''}`;
      byCode.set(key, [...(byCode.get(key) ?? []), line]);
    }
    return [...byCode].map(([key, own]) => ({ code: key.split(' ')[0] ?? '', net: net(own) }));
  };
  const all = posted(world, world.year.startsOn, asOf);
  const now = balances(all);
  const before = balances(all.filter(({ entry }) => entry.journalCode === 'AN'));
  const pick = (of: typeof now, prefixes: readonly string[]) =>
    of.filter(({ code, net: value }) =>
      prefixes.some((prefix) => {
        if (prefix.endsWith('+')) return code.startsWith(prefix.slice(0, -1)) && isPositive(value);
        if (prefix.endsWith('-')) return code.startsWith(prefix.slice(0, -1)) && isNegative(value);
        return code.startsWith(prefix);
      }),
    );
  const line = (
    key: string,
    prefixes: readonly string[],
    sign: 1 | -1,
    withGross: boolean,
    previous: string | null,
  ): api.FinancialLine => {
    const level = levelOf(key, prefixes);
    const signed = (value: string) => (sign === 1 ? value : negate(value));
    const own = pick(now, prefixes);
    const worn = own.filter(({ code }) => code.startsWith('28'));
    const amount = signed(sum(own.map((item) => item.net)));
    const depreciation = negate(sum(worn.map((item) => item.net)));
    const codes = [...new Set(own.map(({ code }) => code))].sort();
    if (level === 'HEADING') {
      return {
        key,
        level,
        gross: null,
        depreciation: null,
        amount: null,
        previous: null,
        accounts: [],
      };
    }
    return {
      key,
      level,
      gross: withGross ? add(amount, depreciation) : null,
      depreciation: withGross ? depreciation : null,
      amount,
      previous: previous ?? signed(sum(pick(before, prefixes).map((item) => item.net))),
      accounts:
        level === 'LINE'
          ? codes.map((code) => ({
              code,
              amount: signed(sum(own.filter((item) => item.code === code).map((i) => i.net))),
            }))
          : [],
    };
  };
  const assets = PLACES.map(([key, prefixes]) => line(key, prefixes, 1, true, null));
  const liabilities = OWED.map(([key, prefixes]) => line(key, prefixes, -1, false, null));
  const income = INCOME.map(([key, prefixes, sign]) => {
    const own = line(key, prefixes, sign, false, ZERO);
    return { ...own, previous: round(multiply(own.amount ?? ZERO, '0.87'), 2) };
  });
  const last = (rows: readonly api.FinancialLine[]) => rows.at(-1)?.amount ?? ZERO;
  return { assets, liabilities, income, difference: subtract(last(assets), last(liabilities)) };
}

// Answers ----------------------------------------------------------------------------

export const accounting: MockArea = (state) => {
  const world = build();
  const { accounts, account, ref, year, periods, entries, waiting, letters } = world;
  const rules = SAMPLE_RULES.flatMap(({ source, journal, rows }) =>
    rows.map(([eventKey, debit, credit, variable]): api.PostingRule => ({
      id: uuid(),
      source,
      eventKey,
      journalCode: journal,
      debit: ref(account(debit)),
      credit: ref(account(credit)),
      variableSide: variable ?? null,
      version: 1,
    })),
  );
  const cut = <Item>(
    items: readonly Item[],
    query: { cursor?: string | undefined; limit: number },
  ) => {
    const start = Number(query.cursor ?? 0);
    const next = start + query.limit;
    return {
      items: items.slice(start, next),
      nextCursor: next < items.length ? String(next) : null,
    };
  };
  const dress = (item: Entry): Entry => ({
    ...item,
    periodStatus: world.periodOf(item.date).status,
  });
  const summary = (item: Entry): api.JournalEntrySummary => ({
    id: item.id,
    journalCode: item.journalCode,
    status: item.status,
    number: item.number,
    date: item.date,
    documentDate: item.documentDate,
    reference: item.reference,
    label: item.label,
    source: item.source,
    total: item.total,
  });
  const showPeriod = (period: (typeof periods)[number]): api.AccountingPeriod => {
    const own = entries.filter(({ date: on }) => on >= period.startsOn && on <= period.endsOn);
    const done = own.filter(({ status }) => status === 'POSTED');
    return {
      ...period,
      entries: done.length,
      drafts: own.length - done.length,
      waiting: waiting.filter(({ date: on }) => on >= period.startsOn && on <= period.endsOn)
        .length,
      debit: sum(done.map(({ total }) => total)),
    };
  };
  // Two clients were delivered at the end of last month and will be invoiced in this one.
  const accrued = new Map<string, { id: string; number: string }[]>();
  const toInvoice = (periodId: string) => {
    const period = found(periods.find(({ id }) => id === periodId));
    const isDue = period.periodNo === THIS_MONTH - 1;
    const month = period.endsOn.slice(5, 7);
    const clients = (isDue ? world.customers.slice(1, 3) : []).map((who, i) => {
      const ht = ['184500', '96240'][i] ?? '0';
      const tva = round(multiply(ht, '0.19'), 2);
      return {
        who,
        id: who.id,
        name: who.name,
        ht,
        tva,
        ttc: add(ht, tva),
        deliveries: (i === 0 ? ['000412', '000418'] : ['000415']).map((no, j) => ({
          id: uuid(),
          number: `BL-${YEAR}-${no}`,
          date: `${YEAR}-${month}-${28 + j}`,
        })),
      };
    });
    const total = {
      ht: sum(clients.map(({ ht }) => ht)),
      tva: sum(clients.map(({ tva }) => tva)),
      ttc: sum(clients.map(({ ttc }) => ttc)),
    };
    return { period, clients, total };
  };
  const proposalOf = (periodId: string): api.UninvoicedProposal => {
    const { period, clients, total } = toInvoice(periodId);
    const done = accrued.get(periodId) ?? [];
    return {
      asOf: period.endsOn,
      state: clients.length === 0 ? 'NONE' : done.length > 0 ? 'ACCEPTED' : 'PROPOSED',
      clients: clients.map(({ who: _who, ...client }) => client),
      total,
      toPost: done.length > 0 ? '0' : total.ttc,
      entries: done,
    };
  };
  const isProvisional = (from: string, to: string) =>
    periods.some(
      ({ startsOn, endsOn, status }) => startsOn <= to && endsOn >= from && status !== 'LOCKED',
    ) || waiting.some(({ date: on }) => on <= to);
  const partnerOf = (id: string | null | undefined): Partner | null =>
    [...world.customers, ...world.suppliers].find((item) => item.id === id) ?? null;
  type Input = {
    accountId: string;
    partnerId?: string | null | undefined;
    label?: string | null | undefined;
    debit?: string | undefined;
    credit?: string | undefined;
    dueDate?: string | null | undefined;
  };
  const linesFrom = (inputs: readonly Input[]): Line[] =>
    inputs.map((input, index) => ({
      id: uuid(),
      lineNo: index + 1,
      account: ref(found(accounts.find(({ id }) => id === input.accountId))),
      partner: partnerOf(input.partnerId),
      label: input.label ?? null,
      debit: sum([input.debit ?? '0']),
      credit: sum([input.credit ?? '0']),
      dueDate: input.dueDate ?? null,
      letter: null,
    }));
  const need = (id: string) => found(entries.find((item) => item.id === id));
  const isOpenOn = (on: string) => {
    if (world.periodOf(on).status !== 'OPEN') throw new MockProblem('accounting.period_closed');
  };
  const publish = (item: Entry) => {
    isOpenOn(item.date);
    if (!isZero(net(item.lines))) throw new MockProblem('accounting.unbalanced');
    item.status = 'POSTED';
    item.number = world.numberFor(item.journalCode, item.date);
    item.postedAt = new Date().toISOString();
    item.version += 1;
    for (const line of item.lines) account(line.account.code).used = true;
    return dress(item);
  };
  const postFact = (fact: api.AccountingFact): boolean => {
    if (fact.status === 'FAILED') return false;
    const plan = found(world.planned.get(fact.id));
    world.entry(plan.journalCode, plan.on, plan.label, plan.sides, plan);
    waiting.splice(waiting.indexOf(fact), 1);
    return true;
  };
  const flat = (line: Flat) => ({
    id: line.id,
    entryId: line.entry.id,
    date: line.entry.date,
    journalCode: line.entry.journalCode,
    number: line.entry.number ?? '',
    reference: line.entry.reference,
    label: line.label ?? line.entry.label,
    partner: line.partner,
    debit: line.debit,
    credit: line.credit,
    letter: line.letter,
  });
  const matchable = (accountId: string, partnerId: string | undefined) =>
    posted(world, year.startsOn, year.endsOn).filter(
      (line) => line.account.id === accountId && line.partner?.id === partnerId,
    );
  /** The entry itself, not the copy a report reads. */
  const original = (id: string) =>
    found(entries.flatMap(({ lines }) => lines).find((line) => line.id === id));
  const rowsOf = (from: string, to: string, prefix = '') => {
    const lines = posted(world, year.startsOn, to, prefix);
    const used = [...new Set(lines.map(({ account: { code } }) => code))].sort();
    return used.map((code) => ({
      code,
      ...sixColumns(
        lines.filter((line) => line.account.code === code),
        from,
      ),
    }));
  };

  return [
    route(api.accountingSetup.get, () => ({
      ready: true,
      suggestedYearStart: year.startsOn,
      autoPosting: state.rights.flags.enable_auto_scf_posting,
      journals: world.journals,
    })),
    route(api.accountingSetup.open, () => ({ yearId: year.id, accounts: accounts.length })),
    route(api.glAccounts.list, () => ({ items: accounts.map((item) => ({ ...item })) })),
    route(api.glAccounts.create, ({ body }) => {
      if (accounts.some(({ code }) => code === body.code)) {
        throw new MockProblem('resource.already_exists', {
          fields: [{ path: 'code', code: 'already_exists' }],
        });
      }
      const created: Account = {
        id: uuid(),
        code: body.code,
        nameFr: body.nameFr,
        nameAr: body.nameAr ?? null,
        type: 'ASSET',
        isPostable: true,
        isReconcilable: body.isReconcilable,
        needsPartner: /^4[01]/.test(body.code),
        treasuryAccountId: null,
        archived: false,
        used: false,
        version: 1,
      };
      accounts.push(created);
      accounts.sort((a, b) => (a.code < b.code ? -1 : 1));
      return { ...created };
    }),
    route(api.glAccounts.update, ({ params, body }) => {
      const target = found(accounts.find(({ id }) => id === params.id));
      const { version, ...changes } = body;
      Object.assign(target, changes, { version: version + 1 });
      return { ...target };
    }),
    route(api.postingRules.list, () => ({ items: rules })),
    route(api.postingRules.update, ({ params, body }) => {
      const rule = found(rules.find(({ id }) => id === params.id));
      const at = (id: string | undefined, current: api.AccountRef) =>
        id ? ref(found(accounts.find((item) => item.id === id))) : current;
      rule.debit = at(body.debitAccountId, rule.debit);
      rule.credit = at(body.creditAccountId, rule.credit);
      rule.version += 1;
      return { ...rule };
    }),

    route(api.journalEntries.list, ({ query }) =>
      cut(
        entries
          .filter(
            (item) =>
              (!query.journalId || item.journalId === query.journalId) &&
              (!query.status || item.status === query.status) &&
              (!query.source || item.source === query.source) &&
              (!query.from || item.date >= query.from) &&
              (!query.to || item.date <= query.to) &&
              matches(query.q, item.label, item.reference, item.number),
          )
          .sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1))
          .map(summary),
        query,
      ),
    ),
    route(api.journalEntries.get, ({ params }) => dress(need(params.id))),
    route(api.journalEntries.create, ({ body }) => {
      const lines = linesFrom(body.lines);
      const created = world.entry('OD', body.date, body.label, [], {
        draft: true,
        reference: body.reference ?? null,
      });
      Object.assign(created, {
        journalId: body.journalId,
        journalCode: found(world.journals.find(({ id }) => id === body.journalId)).code,
        lines,
        total: sum(lines.map(({ debit }) => debit)),
      });
      return dress(created);
    }),
    route(api.journalEntries.update, ({ params, body }) => {
      const target = need(params.id);
      const lines = linesFrom(body.lines);
      Object.assign(target, {
        journalId: body.journalId,
        journalCode: found(world.journals.find(({ id }) => id === body.journalId)).code,
        date: body.date,
        reference: body.reference ?? null,
        label: body.label,
        lines,
        total: sum(lines.map(({ debit }) => debit)),
        version: body.version + 1,
      });
      return dress(target);
    }),
    route(api.journalEntries.remove, ({ params }) => {
      entries.splice(entries.indexOf(need(params.id)), 1);
      return nothing;
    }),
    route(api.journalEntries.post, ({ params }) => publish(need(params.id))),
    route(api.journalEntries.reverse, ({ params, body }) => {
      const target = need(params.id);
      if (target.reversedBy) throw new MockProblem('accounting.not_reversible');
      isOpenOn(body.date);
      const created = world.entry(
        target.journalCode,
        body.date,
        `Contrepassation ${target.number}`,
        target.lines.map((line) => [line.account.code, line.credit, line.debit, line.partner]),
        { reference: target.reference, source: target.source },
      );
      created.reverses = { id: target.id, number: target.number };
      target.reversedBy = { id: created.id, number: created.number };
      return dress(created);
    }),
    route(api.journalEntries.partners, ({ query }) => ({
      items: [...world.customers, ...world.suppliers].filter(({ code, name }) =>
        matches(query.q, code, name),
      ),
    })),

    route(api.accountingFacts.list, ({ query }) => {
      const failed = waiting.filter(({ status }) => status === 'FAILED');
      return {
        ...cut(
          query.view === 'skipped' ? [] : query.view === 'failed' ? failed : [...waiting],
          query,
        ),
        pending: waiting.length - failed.length,
        failed: failed.length,
      };
    }),
    route(api.accountingFacts.preview, ({ params }) => {
      const plan = found(world.planned.get(params.id));
      const fact = found(waiting.find(({ id }) => id === params.id));
      if (fact.problem) throw new MockProblem('accounting.source_unbalanced');
      return {
        journalCode: plan.journalCode,
        date: plan.on,
        lines: plan.sides.map(([code, debit, credit, who]) => ({
          account: ref(account(code)),
          partnerName: who?.name ?? null,
          debit: sum([debit]),
          credit: sum([credit]),
        })),
      };
    }),
    route(api.accountingFacts.post, ({ body }) => {
      const chosen = waiting.filter(({ id }) => !body.ids || body.ids.includes(id));
      const done = chosen.filter(postFact).length;
      return { posted: done, failed: chosen.length - done, remaining: waiting.length };
    }),
    route(api.accountingFacts.skip, ({ params, body }) => {
      const fact = found(waiting.find(({ id }) => id === params.id));
      waiting.splice(waiting.indexOf(fact), 1);
      return { ...fact, status: 'SKIPPED' as const, problem: null, reason: body.reason };
    }),

    route(api.accountLedger.get, ({ query }) => {
      const target = found(accounts.find(({ code }) => code === query.code));
      const all = posted(world, year.startsOn, query.to, query.code).filter(
        ({ partner }) => !query.partnerId || partner?.id === query.partnerId,
      );
      const columns = sixColumns(all, query.from);
      const opening = subtract(columns.openingDebit, columns.openingCredit);
      let balance = opening;
      const lines = all
        .filter(({ entry }) => entry.date >= query.from && entry.journalCode !== 'AN')
        .map((line): api.LedgerLine => {
          balance = add(balance, subtract(line.debit, line.credit));
          return { ...flat(line), balance };
        });
      return {
        ...cut(lines, query),
        account: ref(target),
        opening,
        debit: columns.debit,
        credit: columns.credit,
        closing: subtract(columns.closingDebit, columns.closingCredit),
      };
    }),
    route(api.trialBalance.get, ({ query }) => {
      const rows = rowsOf(query.from, query.to);
      const totals = addSix(rows);
      const digits = query.level === 'all' ? [1, 2, 3] : [1, Number(query.level)];
      const under = (size: number) =>
        [...new Set(rows.map(({ code }) => code.slice(0, size)))].map((code) => ({
          code,
          own: rows.filter((row) => row.code.startsWith(code)),
        }));
      const named = (code: string) => {
        const target = accounts.find((item) => item.code === code);
        return {
          nameFr: target?.nameFr ?? `Classe ${code}`,
          nameAr: target?.nameAr ?? `الصنف ${code}`,
        };
      };
      const shown =
        query.level === 'all'
          ? [
              ...rows.map((row) => ({ ...row, ...named(row.code), isTotal: false })),
              ...digits.slice(0, 2).flatMap((size) =>
                under(size).map(({ code, own }) => ({
                  ...addSix(own),
                  code,
                  ...named(code),
                  isTotal: true,
                })),
              ),
            ]
          : [
              ...under(Number(query.level)).map(({ code, own }) => ({
                ...addSix(own),
                code,
                ...named(code),
                isTotal: false,
              })),
              ...under(1).map(({ code, own }) => ({
                ...addSix(own),
                code,
                ...named(code),
                isTotal: true,
              })),
            ];
      return {
        // `AN` is an opening, not a movement; totals follow their accounts.
        rows: shown.sort((a, b) =>
          a.code === b.code
            ? Number(a.isTotal) - Number(b.isTotal)
            : a.code.startsWith(b.code)
              ? -1
              : b.code.startsWith(a.code)
                ? 1
                : a.code < b.code
                  ? -1
                  : 1,
        ),
        totals,
        journals: { debit: totals.debit, credit: totals.credit },
        balanced: totals.debit === totals.credit,
        provisional: isProvisional(query.from, query.to),
      };
    }),
    route(api.trialBalance.partners, ({ query }) => {
      const lines = posted(world, year.startsOn, query.to, query.code);
      const ids = [...new Set(lines.map(({ partner }) => partner?.id ?? null))];
      const rows = ids
        .map((id) => ({
          partner: partnerOf(id),
          ...sixColumns(
            lines.filter(({ partner }) => (partner?.id ?? null) === id),
            query.from,
          ),
        }))
        .sort((a, b) => (a.partner?.name ?? '').localeCompare(b.partner?.name ?? ''));
      return { rows, totals: addSix(rows) };
    }),

    route(api.lettering.partners, ({ query }) => {
      const open = posted(world, year.startsOn, year.endsOn).filter(
        (line) => line.account.id === query.accountId && !letters.has(line.id),
      );
      const ids = [...new Set(open.map(({ partner }) => partner?.id ?? null))];
      return {
        items: ids.map((id) => {
          const own = open.filter(({ partner }) => (partner?.id ?? null) === id);
          return {
            partner: partnerOf(id),
            openLines: own.length,
            balance: net(own),
            oldest: own[0]?.entry.date ?? year.startsOn,
          };
        }),
      };
    }),
    route(api.lettering.lines, ({ query }) => {
      const lines = matchable(query.accountId, query.partnerId)
        .filter(({ id }) => letters.has(id) === (query.view === 'matched'))
        .map((line): api.LetteringLine => ({
          ...flat(line),
          dueDate: line.dueDate,
          groupId: letters.get(line.id)?.id ?? null,
          partial: letters.get(line.id)?.partial ?? false,
        }));
      if (query.view === 'matched')
        lines.sort((a, b) => (b.letter ?? '').localeCompare(a.letter ?? ''));
      return cut(lines, query);
    }),
    route(api.lettering.create, ({ body }) => {
      const lines = body.lineIds.map(original);
      const balanced = isZero(net(lines));
      if (!balanced && !body.partial) throw new MockProblem('accounting.lettering_unbalanced');
      const { id, code } = world.letter(lines, !balanced);
      return { id, code, balanced };
    }),
    route(api.lettering.auto, ({ body }) => {
      const open = matchable(body.accountId, body.partnerId).filter(({ id }) => !letters.has(id));
      let groups = 0;
      let count = 0;
      for (const reference of new Set(open.map(({ entry }) => entry.reference))) {
        const own = open.filter(({ entry }) => entry.reference === reference);
        if (!reference || own.length < 2 || !isZero(net(own))) continue;
        world.letter(own.map(({ id }) => original(id)));
        groups += 1;
        count += own.length;
      }
      return { groups, lines: count };
    }),
    route(api.lettering.remove, ({ params }) => {
      for (const line of entries.flatMap(({ lines }) => lines)) {
        if (letters.get(line.id)?.id !== params.id) continue;
        letters.delete(line.id);
        line.letter = null;
      }
      return nothing;
    }),

    route(api.accountingPeriods.years, () => ({
      items: [{ ...year, periods: periods.map(showPeriod) }],
    })),
    ...(['close', 'reopen', 'lock'] as const).map((action) =>
      route(api.accountingPeriods[action], ({ params }: { params: { id: string } }) => {
        const period = found(periods.find(({ id }) => id === params.id));
        const { drafts, waiting: left } = showPeriod(period);
        if (action !== 'reopen' && drafts + left > 0)
          throw new MockProblem('accounting.period_not_ready');
        period.status = ({ close: 'CLOSED', reopen: 'OPEN', lock: 'LOCKED' } as const)[action];
        if (action === 'lock') {
          period.lockedAt = new Date().toISOString();
          period.lockedBy = state.me?.user.fullName ?? null;
          period.recordHash = '3f7a91c4'.repeat(8);
        }
        period.version += 1;
        return showPeriod(period);
      }),
    ),
    route(api.uninvoicedSales.get, ({ params }) => proposalOf(params.id)),
    route(api.uninvoicedSales.accept, ({ params }) => {
      const { period, total, clients } = toInvoice(params.id);
      const [year4, month2] = period.endsOn.split('-').map(Number);
      const first = new Date(Date.UTC(year4 ?? 0, month2 ?? 0, 1)).toISOString().slice(0, 10);
      const sides = [
        ...clients.map((c): Side => ['418', c.ttc, '0', c.who]),
        ['700', '0', total.ht] as Side,
        ['4458', '0', total.tva] as Side,
      ];
      const created = world.entry('OD', period.endsOn, 'Factures à établir', sides, {
        reference: period.endsOn.slice(0, 7),
        source: 'MANUAL',
      });
      const undone = world.entry(
        'OD',
        first,
        'Extourne des factures à établir',
        sides.map(([code, debit, credit, who]): Side => [code, credit, debit, who ?? null]),
        { reference: period.endsOn.slice(0, 7), source: 'MANUAL' },
      );
      undone.reverses = { id: created.id, number: created.number };
      created.reversedBy = { id: undone.id, number: undone.number };
      accrued.set(period.id, [{ id: created.id, number: created.number ?? '' }]);
      return proposalOf(period.id);
    }),
    route(api.accountingPeriods.closeYear, () => {
      year.status = 'CLOSED';
      return {
        openingEntryId: null,
        result: negate(
          net(
            posted(world, year.startsOn, year.endsOn).filter(({ account: { code } }) =>
              /^[67]/.test(code),
            ),
          ),
        ),
      };
    }),

    route(api.accountingControls.get, ({ query }) => {
      const at = (prefix: string) => net(posted(world, year.startsOn, query.asOf, prefix));
      const late = waiting.filter(({ date: on }) => on <= query.asOf);
      const drafts = entries.filter(
        ({ status, date: on }) => status === 'DRAFT' && on <= query.asOf,
      ).length;
      const missing = sum(
        late
          .filter(({ source }) => source === 'SALES_DOCUMENT')
          .map(({ id }) => world.planned.get(id)?.sides[0]?.[1] ?? '0'),
      );
      const control = (
        key: api.AccountingControl['key'],
        status: api.AccountingControl['status'],
        accountingFigure: string,
        extra: Partial<api.AccountingControl> = {},
      ): api.AccountingControl => ({
        key,
        status,
        accounting: accountingFigure,
        expected: null,
        difference: null,
        accountCode: null,
        detail: null,
        ...extra,
      });
      const zeroed = (key: api.AccountingControl['key'], code: string) =>
        control(key, isZero(at(code)) ? 'OK' : 'WARNING', at(code), { accountCode: code });
      return {
        asOf: query.asOf,
        items: [
          control('ENTRIES_BALANCED', 'OK', '0'),
          control('LEDGER_EQUALS_JOURNALS', 'OK', '0'),
          control('WAITING_FACTS', late.length ? 'ERROR' : 'OK', String(late.length)),
          control('DRAFTS', drafts ? 'WARNING' : 'OK', String(drafts)),
          control('CUSTOMERS', isZero(missing) ? 'OK' : 'ERROR', at('411'), {
            expected: add(at('411'), missing),
            difference: negate(missing),
            accountCode: '411',
          }),
          control('SUPPLIERS', 'OK', at('401'), { accountCode: '401' }),
          control('STOCK', 'OK', at('30'), { accountCode: '30' }),
          control('TREASURY', 'OK', at('512001'), {
            accountCode: '512001',
            detail: 'BNA Oued Smar',
          }),
          control('TREASURY', 'OK', at('531001'), { accountCode: '531001', detail: 'Caisse 1' }),
          zeroed('GOODS_IN_TRANSIT', '380'),
          zeroed('SUSPENSE', '471'),
          zeroed('TRANSFERS', '581'),
        ],
      };
    }),
    route(api.financialStatements.get, ({ query }) => {
      const asOf = query.asOf ?? year.endsOn;
      return {
        company: {
          legalName: 'SARL Tell Négoce',
          legalNameAr: 'ش.ذ.م.م تل للتجارة',
          nif: '001416098745213',
          rc: '16/00-0987452B14',
          address: 'Zone industrielle Oued Smar, lot 42, Alger',
        },
        startsOn: year.startsOn,
        asOf,
        previousAsOf: `${Number(YEAR) - 1}-12-31`,
        provisional: isProvisional(year.startsOn, asOf),
        ...statements(world, asOf),
      };
    }),
    route(api.accountingExports.get, ({ params, query }) => ({
      fileName: `${params.kind}-${query.from}-${query.to}.csv`,
      content: `\uFEFFCompte;Débit;Crédit\r\n${rowsOf(query.from, query.to)
        .map(({ code, debit, credit }) => [code, debit, credit].join(';').replaceAll('.', ','))
        .join('\r\n')}\r\n`,
    })),

    route(api.accountantPortal.get, () => {
      const failed = waiting.filter(({ status }) => status === 'FAILED').length;
      const lines = posted(world, year.startsOn, year.endsOn);
      const of = (test: RegExp) =>
        negate(net(lines.filter(({ account: { code } }) => test.test(code))));
      const companies: ResponseOf<typeof api.accountantPortal.get>['companies'] = (
        state.me?.dossiers ?? []
      ).map(({ id, isDefault }) =>
        isDefault
          ? {
              dossierId: id,
              ready: true,
              yearLabel: year.label,
              periods: periods.map(({ startsOn, status }) => ({ startsOn, status })),
              lastEntryDate: lines.at(-1)?.entry.date ?? null,
              waiting: waiting.length - failed,
              failed,
              drafts: entries.filter(({ status }) => status === 'DRAFT').length,
              sales: of(/^70/),
              result: of(/^[67]/),
            }
          : {
              dossierId: id,
              ready: true,
              yearLabel: year.label,
              periods: periods.map(({ startsOn }) => ({
                startsOn,
                status: startsOn < date(Math.max(1, THIS_MONTH - 1), 1) ? 'LOCKED' : 'CLOSED',
              })),
              lastEntryDate: date(THIS_MONTH, 18),
              waiting: 0,
              failed: 0,
              drafts: 0,
              sales: '18240650.0000',
              result: '-312480.5000',
            },
      );
      return { companies };
    }),
  ];
};
