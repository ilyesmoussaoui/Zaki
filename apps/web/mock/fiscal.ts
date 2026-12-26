import { api, type ResponseOf } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { add, multiply, quotient, round, subtract, sum } from '../src/decimal.js';
import { monthBefore } from '../src/shared/period.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import { SUPPLIERS } from './purchasing.js';
import { at, CLIENTS, day, TODAY, TVA } from './world.js';

/** Returns, statements and proofs of the sample company. Every number is invented. */

type Return = ResponseOf<typeof api.g50.get>;
type Line = Return['lines'][number];
type Entry = ResponseOf<typeof api.g50.entries>['items'][number];
type Row = ResponseOf<typeof api.etat104.rows>['items'][number];
type Summary = ResponseOf<typeof api.clientStatements.get>;
type Report = ResponseOf<typeof api.integrity.report>;
type Pack = ResponseOf<typeof api.auditPacks.get>;

const RULESET_ID = uuid();
const RULESET = { code: 'DZ-EXEMPLE', version: 1 };
const THIS_MONTH = TODAY.slice(0, 7);
const LAST_MONTH = monthBefore(TODAY, 1);
const YEAR = Number(TODAY.slice(0, 4));
const hash = (seed: number) =>
  Array.from({ length: 64 }, (_, i) =>
    ((seed * 7919 + i * i * 31 + i * seed) % 16).toString(16),
  ).join('');
const excel = (name: string) => ({
  name,
  mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  bytes: Uint8Array.from(new TextEncoder().encode('Exemple')),
});

// G50 --------------------------------------------------------------------------------------

const line = (
  key: string,
  labelFr: string,
  labelAr: string,
  base: string,
  amount: string,
  documents = 0,
  extra: Partial<Line> = {},
): Line => ({
  key,
  officialCode: null,
  labelFr,
  labelAr,
  rate: null,
  base,
  amount,
  documents,
  avoirs: null,
  hasEntries: documents > 0,
  ...extra,
});

const FIRST_MONTH = monthBefore(TODAY, 14);

function makeReturn(month: string): Return {
  const current = month === THIS_MONTH;
  const amounts = current
    ? { a: ['640000', '121600'], b: ['212000', '19080'], buy: ['300000', '57000'] }
    : { a: ['950000', '180500'], b: ['400000', '36000'], buy: ['700000', '133000'] };
  const [aBase = '', aTax = ''] = amounts.a;
  const [bBase = '', bTax = ''] = amounts.b;
  const [buyBase = '', buyTax = ''] = amounts.buy;
  const collected = add(aTax, bTax);
  const deductible = current ? buyTax : add(buyTax, '19000');
  const late = current ? '0' : '3800';
  const credit = month === FIRST_MONTH || !current ? '12000' : '0';
  const tvaDue = subtract(subtract(subtract(collected, deductible), late), credit);
  const stamp = current ? '2310' : '4215';
  const irg = '7042';
  const toPay = sum([tvaDue, stamp, irg]);
  const filed = month < LAST_MONTH;
  const due = `${monthBefore(`${month}-01`, -1)}-20`;
  const seed = Number(month.replace('-', ''));
  return {
    month,
    status: filed ? 'FILED' : 'OPEN',
    revision: 0,
    dueDate: due,
    toPay,
    filedOn: filed ? `${due.slice(0, 7)}-17` : null,
    version: filed ? 3 : 0,
    lines: [
      line('SALES_TVA19', 'Ventes à 19 %', 'المبيعات بنسبة 19 %', aBase, aTax, 412, {
        rate: '19',
        avoirs: { base: '-50000', amount: '-9500', documents: 7 },
      }),
      line('SALES_TVA9', 'Ventes à 9 %', 'المبيعات بنسبة 9 %', bBase, bTax, 96, {
        rate: '9',
        avoirs: { base: '0', amount: '0', documents: 0 },
      }),
      line(
        'SALES_EXEMPT',
        'Ventes exonérées ou en franchise',
        'المبيعات المعفاة أو بالإعفاء من الرسم',
        '62000',
        '0',
        4,
        { avoirs: { base: '0', amount: '0', documents: 0 } },
      ),
      line(
        'TVA_REGULARISATION',
        'TVA à reverser (régularisation)',
        'الرسم الواجب إرجاعه (تسوية)',
        '0',
        '0',
      ),
      line(
        'DEDUCTIBLE_GOODS_SERVICES',
        'TVA déductible sur biens et services',
        'الرسم القابل للخصم على السلع والخدمات',
        buyBase,
        buyTax,
        58,
      ),
      line(
        'DEDUCTIBLE_CAPITAL_GOODS',
        'TVA déductible sur investissements',
        'الرسم القابل للخصم على التجهيزات',
        current ? '0' : '100000',
        current ? '0' : '19000',
        current ? 0 : 1,
      ),
      line(
        'DEDUCTIBLE_CATCHUP',
        'TVA déductible de rattrapage',
        'الرسم القابل للخصم المستدرك',
        current ? '0' : '20000',
        late,
        current ? 0 : 1,
      ),
      line(
        'CREDIT_BROUGHT_FORWARD',
        'Précompte antérieur',
        'الرصيد المرحل من الفترة السابقة',
        '0',
        credit,
      ),
      line('TVA_DUE', 'TVA à payer', 'الرسم الواجب دفعه', '0', tvaDue),
      line(
        'CREDIT_CARRIED_FORWARD',
        'Précompte à reporter',
        'الرصيد المرحل للفترة الموالية',
        '0',
        '0',
      ),
      line('STAMP_DUTY', 'Droit de timbre sur état', 'حق الطابع', '421380', stamp, 186),
      line('IRG_SALARIES', 'IRG sur salaires', 'الضريبة على الدخل - الأجور', '0', irg, 1),
      line('OTHER_MANUAL', 'Autre montant (saisie manuelle)', 'مبلغ آخر (إدخال يدوي)', '0', '0'),
      line('TOTAL_PAYABLE', 'Total à payer', 'المجموع الواجب دفعه', '0', toPay),
    ],
    refused: current
      ? []
      : [
          { reason: 'CASH_OVER_LIMIT', base: '1000000', amount: '190000', documents: 1 },
          { reason: 'MISSING_IDENTITY', base: '70000', amount: '13300', documents: 1 },
        ],
    totals: {
      turnover: add(aBase, bBase),
      turnoverExempt: '62000',
      collected,
      regularisation: '0',
      deductible,
      deductibleLate: late,
      creditBroughtForward: credit,
      creditCarriedForward: '0',
      tvaDue,
      stampDuty: stamp,
      irg,
      other: '0',
      toPay,
    },
    checks: filed
      ? []
      : [
          ...(current
            ? [
                {
                  code: 'MONTH_NOT_OVER' as const,
                  severity: 'BLOCKER' as const,
                  count: 1,
                  params: {},
                },
              ]
            : []),
          { code: 'UNINVOICED_DELIVERIES', severity: 'WARNING', count: 4, params: {} },
          { code: 'CASHBOX_NOT_CLOSED', severity: 'WARNING', count: 1, params: {} },
          ...(current
            ? [
                {
                  code: 'PREVIOUS_MONTH_NOT_FILED' as const,
                  severity: 'WARNING' as const,
                  count: 1,
                  params: { month: LAST_MONTH },
                },
              ]
            : [
                {
                  code: 'SUPPLIER_IDENTITY_MISSING' as const,
                  severity: 'WARNING' as const,
                  count: 1,
                  params: { amount: '13300.0000' },
                },
                {
                  code: 'CASH_OVER_LIMIT' as const,
                  severity: 'WARNING' as const,
                  count: 1,
                  params: { amount: '190000.0000' },
                },
              ]),
          { code: 'OFFICIAL_CODES_UNCONFIRMED', severity: 'WARNING', count: 1, params: {} },
          { code: 'CHAIN_VERIFIED', severity: 'OK', count: 1, params: { at: at(-1, '22:10') } },
        ],
    creditIsManual: month === FIRST_MONTH,
    reference: filed ? `JBT-${seed}-0147` : null,
    ruleset: RULESET,
    proof: filed ? { sequenceNo: String(seed - 195000), recordHash: hash(seed) } : null,
  };
}

const RETURNS = new Map<string, Return>();
for (let back = 14; back >= 0; back -= 1) {
  const month = monthBefore(TODAY, back);
  RETURNS.set(month, makeReturn(month));
}
const returnOf = (month: string) => found(RETURNS.get(month));
function change(month: string, version: number, next: (item: Return) => Partial<Return>): Return {
  const item = returnOf(month);
  if (item.version !== version) throw new MockProblem('resource.version_conflict');
  const changed = { ...item, ...next(item), version: item.version + 1 };
  RETURNS.set(month, changed);
  return changed;
}
const amountOn = (item: Return, key: string, amount: string): Line[] =>
  item.lines.map((other) => (other.key === key ? { ...other, amount } : other));

function entriesOf(month: string, key: string, part: 'ALL' | 'INVOICES' | 'AVOIRS'): Entry[] {
  const item = returnOf(month);
  const refused = key === 'REFUSED';
  const form = item.lines.find((other) => other.key === key);
  if (!refused && !form) throw new MockProblem('resource.not_found');
  const sale = key.startsWith('SALES_');
  const one = (index: number, base: string, amount: string, extra: Partial<Entry> = {}): Entry => {
    const client = CLIENTS[index % CLIENTS.length];
    const supplier = SUPPLIERS[index % SUPPLIERS.length];
    const partner = sale || key === 'STAMP_DUTY' ? client : supplier;
    const date = `${month}-${String(3 + index * 3).padStart(2, '0')}`;
    return {
      id: uuid(),
      kind: sale ? 'TVA_COLLECTED' : key === 'STAMP_DUTY' ? 'STAMP_DUTY' : 'TVA_DEDUCTIBLE',
      source: sale ? 'SALES_DOCUMENT' : key === 'STAMP_DUTY' ? 'PAYMENT' : 'PURCHASE_DOCUMENT',
      sourceId: uuid(),
      documentNumber: `${sale ? 'FAC' : key === 'STAMP_DUTY' ? 'REC' : 'FF'}-${month.slice(0, 4)}-${String(1180 + index * 7).padStart(5, '0')}`,
      documentDate: date,
      taxPointDate: date,
      partnerId: partner?.id ?? null,
      partnerName: partner?.legalName ?? null,
      partnerNif: partner?.nif ?? null,
      rate: form?.rate ?? '19',
      base,
      amount,
      counted: refused ? '0' : amount,
      isLate: key === 'DEDUCTIBLE_CATCHUP',
      nonDeductibleReason: null,
      ...extra,
    };
  };
  if (refused) {
    return item.refused.map((other, index) =>
      one(index + 1, other.base, other.amount, { nonDeductibleReason: other.reason }),
    );
  }
  const list = ['310500', '186240.50', '94000', '61280', '42750.25', '18400'].map((base, index) =>
    one(index, base, form?.rate ? round(quotient(multiply(base, form.rate), '100'), 2) : '0'),
  );
  const avoir = one(6, '-12000', '-2280', {
    documentNumber: `AV-${month.slice(0, 4)}-00031`,
  });
  if (!sale) return list;
  return part === 'AVOIRS' ? [avoir] : part === 'INVOICES' ? list : [...list, avoir];
}

// Statements -------------------------------------------------------------------------------

type Severity = 'BLOCKER' | 'WARNING';
const issue = (code: string, severity: Severity) => ({ code, severity });

const YEARLY: Row[] = CLIENTS.map((client, index): Row => {
  const ht =
    ['18420600', '14118250', '9806400', '8455120', '6240000', '3310780', '1870000'][index] ?? '0';
  const tva =
    ['3412908', '2682467.50', '1863216', '1420311.30', '1185600', '512405.20', '355300'][index] ??
    '0';
  return {
    lineNo: index + 1,
    partnerId: client.id,
    name: client.legalName,
    nif: index === 2 ? null : client.nif,
    rc: client.rc,
    ai: client.ai,
    address: `${client.address ?? ''}, ${client.commune?.nameFr ?? ''}`,
    dgiRegistrationNo: null,
    documentNumber: null,
    documentDate: null,
    ht,
    tva,
    issues: [
      ...(index === 2 ? [issue('NIF_MISSING', 'BLOCKER')] : []),
      ...(client.ai ? [] : [issue('AI_MISSING', 'WARNING')]),
      ...(client.verification.nif === 'UNVERIFIED' ? [issue('NEVER_VERIFIED', 'WARNING')] : []),
      ...(index === 3 ? [issue('VERIFICATION_STALE', 'WARNING')] : []),
    ],
  };
});
const PER_INVOICE: Record<'clients' | 'suppliers', Row[]> = {
  clients: Array.from({ length: 9 }, (_, index): Row => {
    const client = found(CLIENTS[(index * 3) % CLIENTS.length]);
    return {
      ...found(YEARLY.find((row) => row.partnerId === client.id)),
      lineNo: index + 1,
      nif: client.nif,
      dgiRegistrationNo: index % 4 === 3 ? null : `16${String(204418 + index * 311)}`,
      documentNumber: `FAC-${YEAR}-0${1180 + index * 7}`,
      documentDate: `${LAST_MONTH}-${String(2 + index * 3).padStart(2, '0')}`,
      ht: ['310500', '186240.50', '94000'][index % 3] ?? '0',
      tva: ['58995', '35385.70', '8460'][index % 3] ?? '0',
      issues: index % 4 === 3 ? [issue('DGI_NUMBER_MISSING', 'WARNING')] : [],
    };
  }),
  suppliers: SUPPLIERS.filter((item) => item.nif).map((supplier, index): Row => ({
    lineNo: index + 1,
    partnerId: supplier.id,
    name: supplier.legalName,
    nif: supplier.nif,
    rc: supplier.rc,
    ai: supplier.ai,
    address: supplier.address,
    dgiRegistrationNo: null,
    documentNumber: `${2210 + index * 45}/${String(YEAR).slice(2)}`,
    documentDate: `${LAST_MONTH}-${String(4 + index * 6).padStart(2, '0')}`,
    ht: ['420000', '180000', '100000'][index] ?? '0',
    tva: ['79800', '34200', '19000'][index] ?? '0',
    issues: [],
  })),
};

const LEVELS = ['BLOCKER', 'WARNING'] as const;
const worst = (row: Row) =>
  LEVELS.find((level) => row.issues.some((item) => item.severity === level));
const shown = (rows: readonly Row[], { filter, q }: { filter: string; q?: string | undefined }) =>
  rows.filter(
    (row) =>
      (filter === 'ALL' || worst(row) === (filter === 'TO_CORRECT' ? 'BLOCKER' : 'WARNING')) &&
      matches(q, row.name, row.nif, row.rc, row.documentNumber),
  );
const checksOf = (rows: readonly Row[]): Summary['checks'] => {
  const codes = Map.groupBy(
    rows.flatMap((row) => row.issues),
    (item) => item.code,
  );
  return [...codes].map(([code, items]) => ({
    code: code as Summary['checks'][number]['code'],
    severity: items[0]?.severity ?? 'WARNING',
    count: items.length,
    params: {},
  }));
};
const totals = (rows: readonly Row[]) => ({
  rows: rows.length,
  toCorrect: rows.filter((row) => worst(row) === 'BLOCKER').length,
  toCheck: rows.filter((row) => worst(row) === 'WARNING').length,
  totalHt: sum(rows.map((row) => row.ht)),
  totalTva: sum(rows.map((row) => row.tva)),
});

/** What was filed, by kind and period. */
const FILED = new Map<string, { filedOn: string; reference: string }>();
const REVISIONS = new Map<string, number>();
const standing = (key: string, checks: Summary['checks']) => {
  const filed = FILED.get(key);
  return {
    status: filed ? ('FILED' as const) : ('OPEN' as const),
    revision: REVISIONS.get(key) ?? 0,
    filedOn: filed?.filedOn ?? null,
    reference: filed?.reference ?? null,
    checks: filed ? [] : checks,
  };
};
const fileIt = (key: string, body: { filedOn: string; reference: string }) => {
  FILED.set(key, { filedOn: body.filedOn, reference: body.reference });
  return { status: 'FILED' as const, filedOn: body.filedOn };
};
const rectifyIt = (key: string) => {
  if (!FILED.delete(key)) throw new MockProblem('resource.invalid_state');
  const revision = (REVISIONS.get(key) ?? 0) + 1;
  REVISIONS.set(key, revision);
  return { status: 'OPEN' as const, revision };
};

const rowsOfYear = (year: number) =>
  year === YEAR ? YEARLY : year === YEAR - 1 ? YEARLY.filter((row) => !worst(row)) : [];
const rowsOfMonth = (kind: 'clients' | 'suppliers', month: string) =>
  month === THIS_MONTH ? [] : PER_INVOICE[kind];

const monthly = (kind: 'clients' | 'suppliers') => {
  const endpoints = kind === 'clients' ? api.clientStatements : api.supplierStatements;
  return [
    route(endpoints.get, ({ params: { month } }) => {
      const rows = rowsOfMonth(kind, month);
      return {
        month,
        isRequired: kind === 'suppliers' || month >= '2027-01',
        dueDate: `${monthBefore(`${month}-01`, -1)}-20`,
        ...totals(rows),
        ...standing(kind + month, checksOf(rows)),
      };
    }),
    route(endpoints.rows, ({ params: { month }, query }) =>
      page(shown(rowsOfMonth(kind, month), query)),
    ),
    route(endpoints.export, ({ params: { month } }) => excel(`etat-${kind}-${month}.xlsx`)),
    route(endpoints.file, ({ params: { month }, body }) => fileIt(kind + month, body)),
    route(endpoints.rectify, ({ params: { month } }) => rectifyIt(kind + month)),
  ];
};

// Proof ------------------------------------------------------------------------------------

/** `?chaine=alteree` shows what a changed record looks like. */
const ALTERED = new URLSearchParams(globalThis.location?.search).get('chaine') === 'alteree';
const CHAINS = [
  { id: uuid(), node: { code: 'CLOUD', name: 'Bureau' }, length: '48213', seed: 11 },
  { id: uuid(), node: { code: 'VAN1', name: 'Camion 1' }, length: '3907', seed: 23 },
];
const report = (chain: (typeof CHAINS)[number], by: string | null, when: string): Report => {
  const broken = ALTERED && chain.node.code === 'CLOUD';
  const findings: Report['findings'] = broken
    ? [
        {
          code: 'ROW_MISMATCH',
          sequenceNo: '41877',
          recordType: 'SALES_DOCUMENT',
          recordId: uuid(),
          detail: {
            document: `FAC-${YEAR}-01194`,
            field: 'totals.ttc',
            expected: '369495.0000',
            found: '269495.0000',
          },
        },
        {
          code: 'ROW_MISSING',
          sequenceNo: '42003',
          recordType: 'TREASURY_TRANSACTION',
          recordId: uuid(),
          detail: { document: `REC-${YEAR}-00882` },
        },
        {
          code: 'NUMBER_GAP',
          sequenceNo: null,
          recordType: null,
          recordId: null,
          detail: { document: `FAC-${YEAR}-01201` },
        },
      ]
    : [];
  return {
    id: uuid(),
    at: when,
    by,
    result: broken ? 'BROKEN' : 'VALID',
    chainId: chain.id,
    fromSequenceNo: '1',
    toSequenceNo: chain.length,
    firstBrokenSequenceNo: broken ? '41877' : null,
    findings,
    findingsCount: findings.length,
    comparedTypes: ['SALES_DOCUMENT', 'TREASURY_TRANSACTION'],
  };
};
let reports = CHAINS.map((chain) => report(chain, null, at(-1, '22:10')));

const packs: Pack[] = [
  {
    id: uuid(),
    periodStart: `${YEAR - 1}-10-01`,
    periodEnd: `${YEAR - 1}-12-31`,
    status: 'READY',
    requestedAt: at(-240, '09:12'),
    requestedBy: 'Karim Benali',
    completedAt: at(-240, '09:13'),
    recordsCount: 9120,
    manifestSha256: hash(77),
    retainUntil: `${YEAR + 9}-12-31`,
    file: { name: 'dossier-exemple.zip', sizeBytes: 7_095_186, sha256: hash(78) },
  },
];
let prorata: string | null = null;

const inSequence = (month: string) => {
  const before = RETURNS.get(monthBefore(`${month}-01`, 1));
  if (before && before.status !== 'FILED') throw new MockProblem('fiscal.previous_month_open');
};

const rule = (key: string, valueNumeric: string | null, confidence: 'A' | 'B' | 'C' = 'A') => ({
  key,
  valueNumeric,
  valueText: null,
  legalReference: 'Texte d’exemple',
  confidence,
});

const COMMITMENTS = [{ id: uuid(), appVersion: '1.0.0', issuedOn: `${YEAR}-01-05` }];

export const fiscal: MockArea = (state) => [
  route(api.legalRates.forDate, ({ query }) => {
    if (query.date < '2020') throw new MockProblem('fiscal.ruleset_missing');
    return {
      id: RULESET_ID,
      code: 'DZ-EXEMPLE',
      version: 1,
      legalReference: 'Données d’exemple',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      sha256: '0'.repeat(64),
      content: {
        tvaRates: Object.entries(TVA).map(([code, rate]) => ({
          code,
          rate,
          isExempt: code === 'EXO',
          legalMentionFr: null,
          legalMentionAr: null,
        })),
        stampBrackets: [
          { lowerExclusive: '300', upperInclusive: '30000', dutyPerTranche: '1' },
          { lowerExclusive: '30000', upperInclusive: '100000', dutyPerTranche: '1.5' },
          { lowerExclusive: '100000', upperInclusive: null, dutyPerTranche: '2' },
        ],
        irgBrackets: [],
        contributionRates: [],
        paymentModes: [],
        parameters: [
          rule('stamp_exempt_up_to', '300'),
          rule('stamp_tranche_size', '100'),
          rule('stamp_minimum', '5'),
          rule('stamp_maximum', null),
          rule('supplier_cash_limit_ttc', '1000000'),
          rule('g50_due_day', '20', 'C'),
          { ...rule('client_statement_monthly', null, 'B'), valueText: 'false' },
        ],
        g50Lines: [],
      },
    };
  }),

  route(api.g50.year, ({ query: { year } }) => ({
    year,
    months: [...RETURNS.values()].filter((item) => item.month.startsWith(String(year))),
  })),
  route(api.g50.get, ({ params: { month } }) => returnOf(month)),
  route(api.g50.entries, ({ params: { month }, query }) =>
    page(entriesOf(month, query.line, query.part)),
  ),
  route(api.g50.adjust, ({ params: { month }, body }) =>
    change(month, body.version, (item) => {
      const other = body.other ?? item.totals.other;
      const toPay = add(subtract(item.totals.toPay, item.totals.other), other);
      return {
        toPay,
        totals: { ...item.totals, other, toPay },
        lines: amountOn(item, 'OTHER_MANUAL', other),
      };
    }),
  ),
  route(api.g50.markReady, ({ params: { month }, body }) => {
    if (returnOf(month).checks.some((check) => check.severity === 'BLOCKER'))
      throw new MockProblem('fiscal.checks_blocking');
    return change(month, body.version, () => ({ status: 'READY' }));
  }),
  route(api.g50.reopen, ({ params: { month }, body }) =>
    change(month, body.version, () => ({ status: 'OPEN' })),
  ),
  route(api.g50.file, ({ params: { month }, body }) => {
    inSequence(month);
    return change(month, body.version, () => ({
      status: 'FILED',
      filedOn: body.filedOn,
      reference: body.reference,
      checks: [],
      proof: { sequenceNo: '48214', recordHash: hash(Number(month.slice(5)) + 90) },
    }));
  }),
  route(api.g50.rectify, ({ params: { month } }) => {
    const item = returnOf(month);
    return change(month, item.version, () => ({
      status: 'OPEN',
      revision: item.revision + 1,
      filedOn: null,
      reference: null,
      proof: null,
    }));
  }),
  route(api.g50.export, ({ params: { month } }) => excel(`G50-${month}.xlsx`)),

  route(api.tvaProrata.get, ({ params: { year } }) => ({
    year,
    rate: prorata,
    proposedRate: '96',
  })),
  route(api.tvaProrata.set, ({ params: { year }, body }) => {
    prorata = body.rate;
    return { year, rate: prorata, proposedRate: '96' };
  }),

  route(api.etat104.get, ({ params: { year } }) => {
    const rows = rowsOfYear(year);
    const sums = totals(rows);
    const outsideTva = rows.length > 0 ? '318204' : '0';
    return {
      year,
      dueDate: `${year + 1}-04-30`,
      ...sums,
      ...standing(`104${year}`, [
        ...(year === YEAR
          ? [{ code: 'YEAR_NOT_OVER' as const, severity: 'BLOCKER' as const, count: 1, params: {} }]
          : []),
        ...checksOf(rows),
        ...(year === YEAR
          ? [
              {
                code: 'G50_NOT_FILED' as const,
                severity: 'WARNING' as const,
                count: [...RETURNS.values()].filter(
                  (item) => item.status !== 'FILED' && item.month < THIS_MONTH,
                ).length,
                params: {},
              },
            ]
          : []),
      ]),
      reconciliation: {
        statementTva: sums.totalTva,
        outsideTva,
        g50Tva: add(sums.totalTva, outsideTva),
        otherYearsTva: '0',
        gap: '0',
      },
    };
  }),
  route(api.etat104.rows, ({ params: { year }, query }) => page(shown(rowsOfYear(year), query))),
  route(api.etat104.export, ({ params: { year } }) => excel(`etat-104-${year}.xlsx`)),
  route(api.etat104.file, ({ params: { year }, body }) => fileIt(`104${year}`, body)),
  route(api.etat104.rectify, ({ params: { year } }) => rectifyIt(`104${year}`)),
  ...monthly('clients'),
  ...monthly('suppliers'),

  route(api.integrity.state, () => {
    const seal = {
      sealNo: '214',
      sealHash: hash(5),
      sealedAt: at(-1, '22:05'),
      countersignedAt: at(-1, '22:06'),
    };
    return {
      chains: CHAINS.map(({ id, node, length, seed }, index) => ({
        id,
        node,
        status: 'ACTIVE' as const,
        length,
        headHash: hash(seed),
        lastRecordAt: at(0, '09:41'),
        lastVerification: found(reports[index]),
      })),
      lastSeal: seal,
      lastCountersignedSeal: seal,
    };
  }),
  route(api.integrity.verify, () => {
    const now = new Date().toISOString();
    reports = CHAINS.map((chain) => report(chain, state.me?.user.fullName ?? null, now));
    return { reports };
  }),
  route(api.integrity.report, ({ params: { id } }) =>
    found(reports.find((item) => item.id === id)),
  ),
  route(api.integrity.commitments, () => ({ items: COMMITMENTS })),
  route(api.integrity.commitmentDocument, ({ params: { id } }) => ({
    name: `engagement-zaki-${found(COMMITMENTS.find((item) => item.id === id)).appVersion}.pdf`,
    mimeType: 'application/pdf',
    // Nothing to read, on purpose: a sample text could be taken for the real commitment.
    bytes: Uint8Array.from('%PDF-1.4\n%%EOF', (letter) => letter.charCodeAt(0)),
  })),
  route(api.integrity.lookup, ({ query }) => {
    if (!query.recordHash.startsWith('a')) throw new MockProblem('resource.not_found');
    return {
      chainId: found(CHAINS[0]).id,
      sequenceNo: '41877',
      recordType: 'SALES_DOCUMENT' as const,
      recordId: uuid(),
      documentNumber: `FAC-${YEAR}-01194`,
      occurredAt: at(-9, '14:20'),
    };
  }),

  route(api.auditPacks.list, () => {
    const answer = page(packs.map((item) => ({ ...item })));
    // The next answer finds it built.
    for (const item of packs) {
      if (item.status !== 'QUEUED') continue;
      Object.assign(item, {
        status: 'READY',
        completedAt: new Date().toISOString(),
        recordsCount: 48213,
        manifestSha256: hash(packs.length + 40),
        file: { name: `dossier-${item.periodStart}.zip`, sizeBytes: 5_310_400, sha256: hash(3) },
      });
    }
    return answer;
  }),
  route(api.auditPacks.get, ({ params: { id } }) => found(packs.find((item) => item.id === id))),
  route(api.auditPacks.file, () => ({
    name: 'dossier-exemple.zip',
    mimeType: 'application/zip',
    bytes: Uint8Array.from(new TextEncoder().encode('Exemple')),
  })),
  route(api.auditPacks.request, ({ body }) => {
    if (body.periodEnd > day(0))
      throw new MockProblem('request.invalid', {
        fields: [{ path: 'periodEnd', code: 'in_future' }],
      });
    const created: Pack = {
      id: uuid(),
      ...body,
      status: 'QUEUED',
      requestedAt: new Date().toISOString(),
      requestedBy: state.me?.user.fullName ?? null,
      completedAt: null,
      recordsCount: null,
      manifestSha256: null,
      retainUntil: `${Number(body.periodEnd.slice(0, 4)) + 10}-12-31`,
      file: null,
    };
    packs.unshift(created);
    return created;
  }),
];
