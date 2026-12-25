import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuditIsca, type ChainSerializer } from '../modules/audit-isca/index.js';
import { testDeps } from '../modules/audit-isca/testing/deps.js';
import {
  createFiscalDz,
  fiscalDz,
  g50Serializer,
  type DeclarationCheck,
  type NewTaxEntry,
} from '../modules/fiscal-dz/index.js';
import {
  caller,
  createTenant,
  createTestDatabase,
  dossierContext,
  giveHomeNode,
  newId,
  publishLegalRulesets,
  tenantContext,
  type TestDatabase,
  type TestTenant,
} from './index.js';

let t: TestDatabase;
let call: ReturnType<typeof caller>;
let isca: ReturnType<typeof createAuditIsca>;
let warnings: DeclarationCheck[] = [];
const FEBRUARY = new Date('2027-02-10T09:00:00.000Z');
const MARCH = new Date('2027-03-10T09:00:00.000Z');

beforeAll(async () => {
  t = await createTestDatabase();
  await publishLegalRulesets(t);
  const serializers: ChainSerializer[] = [g50Serializer];
  isca = createAuditIsca(testDeps(t, { serializers }));
  call = caller(
    t,
    createFiscalDz({
      db: t.db,
      chain: isca.calls,
      probes: [isca.declarationCheck, () => Promise.resolve(warnings)],
      clients: () => Promise.resolve(new Map()),
    }),
  );
});
afterAll(() => t.close());

async function company(arrival = '2027-01-02T08:00:00Z'): Promise<TestTenant> {
  const tenant = await createTenant(t);
  await giveHomeNode(t, tenant);
  await t.sql('UPDATE dossiers SET created_at = $2 WHERE id = $1', [tenant.dossierId, arrival]);
  return tenant;
}

const supplier = {
  name: 'SARL Fournisseur',
  nif: '001216098765432',
  rc: null,
  ai: null,
  address: 'Zone industrielle, Rouiba',
  dgiRegistrationNo: null,
};
async function record(c: TestTenant, entries: readonly Partial<NewTaxEntry>[], date: string) {
  const partnerId = await newId(t);
  await t.insert('partners', {
    tenant_id: c.tenantId,
    id: partnerId,
    code: partnerId.slice(-8),
    legal_name: supplier.name,
    is_supplier: true,
  });
  const ids = await Promise.all(entries.map(() => newId(t)));
  await t.db.withTenant(c, async (tx) => {
    const v = await isca.calls.begin(tx, dossierContext(c, new Date(`${date}T10:00:00Z`)));
    const ruleset = await fiscalDz.rulesetOn(tx, date);
    await fiscalDz.recordTax(
      tx,
      v,
      entries.map((e, i): NewTaxEntry => ({
        kind: 'TVA_COLLECTED',
        source: e.kind === 'TVA_DEDUCTIBLE' ? 'PURCHASE_DOCUMENT' : 'SALES_DOCUMENT',
        sourceId: ids[i] ?? '',
        sourceLineKey: 'x',
        rulesetId: ruleset.id,
        tvaCode: null,
        rate: null,
        baseHt: '0',
        taxAmount: '0',
        taxPointDate: date,
        document: { number: `P-${i}`, date: e.taxPointDate ?? date },
        partner: e.kind === 'TVA_DEDUCTIBLE' ? { id: partnerId, ...supplier } : null,
        ...e,
      })),
    );
  });
}

/** fiscal-dz.md, section 12.2. */
const january: readonly Partial<NewTaxEntry>[] = [
  { rate: '19', baseHt: '1000000', taxAmount: '190000' },
  { rate: '9', baseHt: '400000', taxAmount: '36000' },
  { rate: '19', baseHt: '-50000', taxAmount: '-9500' },
  { kind: 'TVA_DEDUCTIBLE', rate: '19', baseHt: '700000', taxAmount: '133000' },
  {
    kind: 'TVA_DEDUCTIBLE',
    rate: '19',
    baseHt: '100000',
    taxAmount: '19000',
    isCapitalGood: true,
  },
  {
    kind: 'TVA_DEDUCTIBLE',
    rate: '19',
    baseHt: '20000',
    taxAmount: '3800',
    taxPointDate: '2026-11-12',
  },
  {
    kind: 'TVA_DEDUCTIBLE',
    rate: '19',
    baseHt: '1000000',
    taxAmount: '190000',
    deductible: { ok: false, reason: 'CASH_OVER_LIMIT' },
  },
  { kind: 'STAMP_DUTY', source: 'PAYMENT', baseHt: '421500', taxAmount: '4215' },
  { kind: 'IRG_WITHHELD', source: 'PAYROLL_RUN', baseHt: '54600', taxAmount: '7042' },
];

const params = (month: string) => ({ params: { month } });
const get = (c: TestTenant, month: string, now = FEBRUARY) =>
  call(api.g50.get, tenantContext(c, now), params(month));
const lineOf = (d: Awaited<ReturnType<typeof get>>, key: string) =>
  d.lines.find((l) => l.key === key);
async function ready(c: TestTenant, month: string, now = FEBRUARY) {
  const { version } = await get(c, month, now);
  return call(api.g50.markReady, tenantContext(c, now), { ...params(month), body: { version } });
}
const send = (c: TestTenant, month: string, version: number, now = FEBRUARY) =>
  call(api.g50.file, tenantContext(c, now), {
    ...params(month),
    body: { version, filedOn: now.toISOString().slice(0, 10), reference: 'JBT-1' },
  });
const fileMonth = async (c: TestTenant, month: string, now = FEBRUARY) =>
  send(c, month, (await ready(c, month, now)).version, now);

describe('the G50 of January 2027', () => {
  it('gives the figures of the specification, and files them in the chain', async () => {
    const c = await company();
    await record(c, january, '2027-01-20');
    const ctx = tenantContext(c, FEBRUARY);
    const opened = await get(c, '2027-01');
    expect([opened.status, opened.version, opened.creditIsManual]).toEqual(['OPEN', 0, true]);
    const month = await call(api.g50.adjust, ctx, {
      ...params('2027-01'),
      body: { version: 0, creditBroughtForward: '12000' },
    });
    expect(month.totals).toEqual({
      turnover: '1350000.0000',
      turnoverExempt: '0.0000',
      collected: '216500.0000',
      regularisation: '0.0000',
      deductible: '152000.0000',
      deductibleLate: '3800.0000',
      creditBroughtForward: '12000.0000',
      creditCarriedForward: '0.0000',
      tvaDue: '48700.0000',
      stampDuty: '4215.0000',
      irg: '7042.0000',
      other: '0.0000',
      toPay: '59957.0000',
    });
    expect(month.dueDate).toBe('2027-02-21'); // The 20th is a Saturday.
    expect(lineOf(month, 'SALES_TVA19')).toMatchObject({
      base: '950000.0000',
      amount: '180500.0000',
      documents: 2,
      avoirs: { base: '-50000.0000', amount: '-9500.0000', documents: 1 },
      hasEntries: true,
    });
    expect(lineOf(month, 'TOTAL_PAYABLE')).toMatchObject({
      amount: '59957.0000',
      hasEntries: false,
    });
    expect(month.refused).toEqual([
      { reason: 'CASH_OVER_LIMIT', base: '1000000.0000', amount: '190000.0000', documents: 1 },
    ]);
    expect(month.checks.map((x) => x.code)).toEqual([
      'CASH_OVER_LIMIT',
      'OFFICIAL_CODES_UNCONFIRMED',
    ]);

    const filed = await fileMonth(c, '2027-01');
    expect(filed).toMatchObject({
      status: 'FILED',
      filedOn: '2027-02-10',
      reference: 'JBT-1',
      toPay: '59957.0000',
      totals: month.totals,
      proof: { sequenceNo: '1' },
    });
    expect(filed.lines).toEqual(month.lines);
    const [event] = await t.sql<{ payload: Record<string, string> }>(
      `SELECT payload FROM outbox_events WHERE event_type = 'fiscal.g50.filed.v1' AND tenant_id = $1`,
      [c.tenantId],
    );
    expect(event?.payload).toMatchObject({
      period: '2027-01',
      tvaDeductible: '155800.0000',
      tvaDeductibleCapitalGoods: '19000.0000',
      totalPayable: '59957.0000',
    });

    // The integrity check rebuilds the return from its rows and finds the same text.
    const verify = caller(t, isca.module);
    const report = await verify(api.integrity.verify, ctx);
    expect(report).toMatchObject({ reports: [{ result: 'VALID', findings: [] }] });

    // Paper shows the first 16 characters of the hash.
    const [entry] = await t.sql<{ hash: string; id: string }>(
      `SELECT record_hash AS hash, record_id AS id FROM isca_chain_entries
        WHERE tenant_id = $1 ORDER BY sequence_no DESC LIMIT 1`,
      [c.tenantId],
    );
    const printed = { query: { recordHash: entry?.hash.slice(0, 16) ?? '' } };
    expect(await verify(api.integrity.lookup, ctx, printed)).toMatchObject({
      recordId: entry?.id,
    });
    const other = tenantContext(await company(), FEBRUARY);
    await expect(verify(api.integrity.lookup, other, printed)).rejects.toMatchObject({
      code: 'resource.not_found',
    });

    const checked = (now: Date) =>
      t.db.withTenant(c, (tx) => isca.declarationCheck(tx, { dossierId: c.dossierId, now }));
    expect(await checked(FEBRUARY)).toMatchObject([{ code: 'CHAIN_VERIFIED', severity: 'OK' }]);
    expect(await checked(MARCH)).toMatchObject([{ code: 'CHAIN_NOT_VERIFIED' }]);

    // Nobody can change it, and what comes later goes to the next month.
    await expect(ready(c, '2027-01')).rejects.toMatchObject({ code: 'fiscal.period_filed' });
    await record(c, [{ rate: '19', baseHt: '100', taxAmount: '19' }], '2027-01-31');
    expect((await get(c, '2027-01')).totals).toEqual(month.totals);
    const next = await get(c, '2027-02', MARCH);
    expect(next.totals.collected).toBe('19.0000');
    expect(next.checks.map((x) => x.code)).toContain('LATE_COLLECTED_TAX');
  });

  it('opens each line to its documents', async () => {
    const c = await company();
    await record(c, january, '2027-01-20');
    const ctx = tenantContext(c, FEBRUARY);
    const entries = async (line: string, part: 'ALL' | 'INVOICES' | 'AVOIRS' = 'ALL') =>
      (await call(api.g50.entries, ctx, { ...params('2027-01'), query: { line, part } })).items.map(
        (e) => [e.amount, e.counted, e.isLate],
      );
    expect(await entries('SALES_TVA19')).toHaveLength(2);
    expect(await entries('SALES_TVA19', 'AVOIRS')).toEqual([['-9500.0000', '-9500.0000', false]]);
    expect(await entries('SALES_TVA19', 'INVOICES')).toHaveLength(1);
    expect(await entries('DEDUCTIBLE_GOODS_SERVICES')).toHaveLength(1);
    expect(await entries('DEDUCTIBLE_CAPITAL_GOODS')).toHaveLength(1);
    expect(await entries('DEDUCTIBLE_CATCHUP')).toEqual([['3800.0000', '3800.0000', true]]);
    expect(await entries('REFUSED')).toEqual([['190000.0000', '0.0000', false]]);
    expect(await entries('STAMP_DUTY')).toHaveLength(1);
    await expect(entries('TOTAL_PAYABLE')).rejects.toMatchObject({ code: 'resource.not_found' });
    const page = await call(api.g50.entries, ctx, {
      ...params('2027-01'),
      query: { line: 'SALES_TVA19', limit: 1 },
    });
    const second = await call(api.g50.entries, ctx, {
      ...params('2027-01'),
      query: { line: 'SALES_TVA19', limit: 1, cursor: page.nextCursor ?? '' },
    });
    expect(second.items[0]?.id).not.toBe(page.items[0]?.id);
    expect(second.nextCursor).toBeNull();
    const file = await call(api.g50.export, ctx, params('2027-01'));
    expect(file.name).toBe('G50-2027-01.xlsx');
    expect(Buffer.from(file.bytes).subarray(0, 2).toString()).toBe('PK');
  });
});

describe('from month to month', () => {
  const buy = { kind: 'TVA_DEDUCTIBLE', rate: '19', baseHt: '1000', taxAmount: '190' } as const;
  const sell = { rate: '19', baseHt: '500', taxAmount: '95' } as const;

  it('counts an invoice with two rates once', async () => {
    const c = await company();
    const [first, second] = [await newId(t), await newId(t)];
    const bought = (sourceId: string, rate: string, taxAmount: string) => ({
      kind: 'TVA_DEDUCTIBLE' as const,
      sourceId,
      sourceLineKey: rate,
      rate,
      baseHt: '1000',
      taxAmount,
    });
    const entries = [
      bought(first, '19', '190'),
      bought(first, '9', '90'),
      bought(second, '19', '190'),
      { ...bought(second, '9', '90'), isCapitalGood: true },
    ];
    await record(c, entries, '2027-01-20');
    const month = await get(c, '2027-01');
    expect(lineOf(month, 'DEDUCTIBLE_GOODS_SERVICES')).toMatchObject({
      base: '3000.0000',
      amount: '470.0000',
      documents: 2,
    });
    expect(lineOf(month, 'DEDUCTIBLE_CAPITAL_GOODS')).toMatchObject({ documents: 1 });
  });

  it('carries the credit, and lists the months of the year', async () => {
    const c = await company();
    await record(c, [buy], '2027-01-20');
    await record(c, [sell], '2027-02-20');
    const february = await get(c, '2027-02', MARCH);
    expect([february.creditIsManual, february.totals.creditBroughtForward]).toEqual([
      false,
      '190.0000',
    ]);
    expect(february.totals.creditCarriedForward).toBe('95.0000');
    await expect(
      call(api.g50.adjust, tenantContext(c, MARCH), {
        ...params('2027-02'),
        body: { version: 0, creditBroughtForward: '1000000' },
      }),
    ).rejects.toMatchObject({ code: 'fiscal.credit_not_editable' });
    const { months } = await call(api.g50.year, tenantContext(c, MARCH), {
      query: { year: 2027 },
    });
    expect(months.map((m) => [m.month, m.dueDate, m.toPay])).toEqual([
      ['2027-01', '2027-02-21', '0.0000'],
      ['2027-02', '2027-03-21', '0.0000'],
      ['2027-03', '2027-04-20', '0.0000'],
    ]);
  });

  it('files in order, and only a month that is over', async () => {
    const c = await company();
    await record(c, [buy], '2027-01-20');
    await expect(ready(c, '2027-02')).rejects.toMatchObject({
      code: 'fiscal.checks_blocking',
      details: { params: { checks: 'MONTH_NOT_OVER' } },
    });
    await expect(get(c, '2027-03')).rejects.toMatchObject({ code: 'resource.not_found' });
    const february = await ready(c, '2027-02', MARCH);
    await expect(send(c, '2027-02', february.version, MARCH)).rejects.toMatchObject({
      code: 'fiscal.previous_month_open',
      details: { params: { month: '2027-01' } },
    });
    await fileMonth(c, '2027-01', MARCH);
    expect((await send(c, '2027-02', february.version, MARCH)).status).toBe('FILED');
  });

  it('refuses to file figures that moved since they were checked', async () => {
    const c = await company();
    await record(c, [sell], '2027-01-20');
    const { version } = await ready(c, '2027-01');
    await record(c, [sell], '2027-01-31');
    await expect(send(c, '2027-01', version)).rejects.toMatchObject({
      code: 'fiscal.figures_changed',
    });
    const reopened = await call(api.g50.reopen, tenantContext(c, FEBRUARY), {
      ...params('2027-01'),
      body: { version },
    });
    expect(reopened.status).toBe('OPEN');
    expect((await fileMonth(c, '2027-01')).toPay).toBe('190.0000');
  });

  it('corrects a filed return with a new one, and warns the month after', async () => {
    const c = await company();
    await record(c, [buy], '2027-01-20');
    await fileMonth(c, '2027-01', MARCH);
    await fileMonth(c, '2027-02', MARCH);
    const opened = await call(api.g50.rectify, tenantContext(c, MARCH), {
      ...params('2027-01'),
      body: { reason: 'Facture oubliée' },
    });
    expect([opened.status, opened.revision]).toEqual(['OPEN', 1]);
    await record(c, [sell], '2027-01-25');
    const corrected = await fileMonth(c, '2027-01', MARCH);
    expect(corrected).toMatchObject({ revision: 1, status: 'FILED' });
    expect(corrected.totals.creditCarriedForward).toBe('95.0000');
    expect((await get(c, '2027-02', MARCH)).checks).toMatchObject([
      { code: 'CREDIT_CHANGED', params: { filed: '190.0000', now: '95.0000' } },
    ]);
    const report = await caller(t, isca.module)(api.integrity.verify, tenantContext(c, MARCH));
    expect(report).toMatchObject({ reports: [{ result: 'VALID', findings: [] }] });
  });

  it('lets one of two people win when both change the return', async () => {
    const c = await company();
    const change = (other: string) =>
      call(api.g50.adjust, tenantContext(c, FEBRUARY), {
        ...params('2027-01'),
        body: { version: 0, other },
      });
    const results = await Promise.allSettled([change('100'), change('200')]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'resource.version_conflict' },
    });
  });

  it('shows what other modules report, and lets a broken chain file in time', async () => {
    const c = await company();
    warnings = [{ code: 'CHAIN_BROKEN', severity: 'BLOCKER', count: 1, params: {} }];
    try {
      const { checks } = await ready(c, '2027-01');
      expect(checks).toContainEqual({
        code: 'CHAIN_BROKEN',
        severity: 'WARNING',
        count: 1,
        params: {},
      });
    } finally {
      warnings = [];
    }
  });
});

describe('the prorata', () => {
  it('is proposed from the year before and reduces what is deducted', async () => {
    const c = await company('2026-01-02T08:00:00Z');
    await record(
      c,
      [
        { rate: '19', baseHt: '801', taxAmount: '152.19' },
        { rate: '0', baseHt: '199' },
      ],
      '2026-12-10',
    );
    const ctx = tenantContext(c, FEBRUARY);
    const year = { params: { year: 2027 } };
    expect(await call(api.tvaProrata.get, ctx, year)).toEqual({
      year: 2027,
      rate: null,
      proposedRate: '81.0000',
    });
    await call(api.tvaProrata.set, ctx, { ...year, body: { rate: '81' } });
    await record(
      c,
      [
        { kind: 'TVA_DEDUCTIBLE', rate: '19', baseHt: '10.55', taxAmount: '2.01' },
        { kind: 'TVA_DEDUCTIBLE', rate: '19', baseHt: '10.55', taxAmount: '2.01' },
      ],
      '2027-01-10',
    );
    // 2.01 × 81 % is 1.6281: 1.63 for each, not 3.26 rounded from the sum of the exact values.
    expect((await get(c, '2027-01')).totals.deductible).toBe('3.2600');
  });
});

describe('the legal rates', () => {
  it('are readable for a day', async () => {
    const c = await company();
    const rates = await call(api.legalRates.forDate, tenantContext(c, FEBRUARY), {
      query: { date: '2027-01-10' },
    });
    expect(rates.code).toBe('DZ-2027');
    expect(rates.content.tvaRates.map((r) => r.code)).toContain('TVA9');
  });
});
