import { api } from '@zaki/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuditIsca } from '../modules/audit-isca/index.js';
import { testDeps } from '../modules/audit-isca/testing/deps.js';
import {
  createFiscalDz,
  fiscalDz,
  g50Serializer,
  type ClientIdentity,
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
let found: DeclarationCheck[] = [];
const directory = new Map<string, ClientIdentity>();
/** All of 2027 is over. */
const NOW = new Date('2028-02-10T09:00:00.000Z');

beforeAll(async () => {
  t = await createTestDatabase();
  await publishLegalRulesets(t);
  isca = createAuditIsca(testDeps(t, { serializers: [g50Serializer] }));
  call = caller(
    t,
    createFiscalDz({
      db: t.db,
      chain: isca.calls,
      probes: [() => Promise.resolve(found)],
      clients: (_, ids) =>
        Promise.resolve(new Map([...directory].filter(([id]) => ids.includes(id)))),
    }),
  );
});
afterAll(() => t.close());
beforeEach(() => {
  found = [];
});

async function company(): Promise<TestTenant> {
  const tenant = await createTenant(t);
  await giveHomeNode(t, tenant);
  await t.sql(`UPDATE dossiers SET created_at = '2027-01-02' WHERE id = $1`, [tenant.dossierId]);
  return tenant;
}

const good: ClientIdentity = {
  name: 'EURL Supérette El Yasmine',
  nif: '000916180142277',
  rc: '09/00-0123456B09',
  ai: '09010204411',
  address: 'Cité 200 Logements, Blida',
  nifState: 'VERIFIED',
  rcState: 'VERIFIED',
};
async function client(c: TestTenant, over: Partial<ClientIdentity> = {}) {
  const id = await newId(t);
  const identity = { ...good, ...over };
  await t.insert('partners', {
    tenant_id: c.tenantId,
    id,
    code: id.slice(-8),
    legal_name: identity.name,
    is_customer: true,
  });
  directory.set(id, identity);
  return { id, ...identity, dgiRegistrationNo: null };
}
type Party = Awaited<ReturnType<typeof client>>;

async function record(
  c: TestTenant,
  partner: Party | null,
  date: string,
  entries: readonly Partial<NewTaxEntry>[],
) {
  const sourceId = await newId(t);
  await t.db.withTenant(c, async (tx) => {
    const v = await isca.calls.begin(tx, dossierContext(c, new Date(`${date}T10:00:00Z`)));
    const ruleset = await fiscalDz.rulesetOn(tx, date);
    await fiscalDz.recordTax(
      tx,
      v,
      entries.map((e, i): NewTaxEntry => ({
        kind: 'TVA_COLLECTED',
        source: 'SALES_DOCUMENT',
        sourceId,
        sourceLineKey: String(i),
        rulesetId: ruleset.id,
        tvaCode: null,
        rate: '19',
        baseHt: '0',
        taxAmount: '0',
        taxPointDate: date,
        document: { number: `FAC-${sourceId.slice(-4)}`, date },
        partner,
        ...e,
      })),
    );
  });
}
const sale = (ht: string, tva: string): Partial<NewTaxEntry> => ({ baseHt: ht, taxAmount: tva });

const year = { params: { year: 2027 } };
const get = (c: TestTenant, now = NOW) => call(api.etat104.get, tenantContext(c, now), year);
const rows = (c: TestTenant, query: object = {}) =>
  call(api.etat104.rows, tenantContext(c, NOW), { ...year, query });
const file = (c: TestTenant, body: object = {}, now = NOW) =>
  call(api.etat104.file, tenantContext(c, now), {
    ...year,
    body: { filedOn: now.toISOString().slice(0, 10), reference: 'G3-1', ...body },
  });
const codes = (checks: readonly { code: string; severity: string; count: number }[]) =>
  checks.map((x) => `${x.severity} ${x.code} ${x.count}`);

async function fileG50(c: TestTenant, month: string) {
  const ctx = tenantContext(c, NOW);
  const params = { params: { month } };
  const { version } = await call(api.g50.get, ctx, params);
  const ready = await call(api.g50.markReady, ctx, { ...params, body: { version } });
  await call(api.g50.file, ctx, {
    ...params,
    body: { version: ready.version, filedOn: '2028-02-10', reference: 'JBT' },
  });
}

describe('the État 104', () => {
  it('has one row per client with the avoirs deducted, and matches the G50s', async () => {
    const c = await company();
    const [a, b] = [
      await client(c),
      await client(c, { name: 'Ets Ferhat', nif: '000916180142278' }),
    ];
    await record(c, a, '2027-03-02', [sale('1000', '190'), { ...sale('500', '45'), rate: '9' }]);
    await record(c, a, '2027-05-02', [sale('-200', '-38')]);
    await record(c, b, '2027-06-02', [sale('8000', '1520')]);
    await record(c, null, '2027-06-03', [{ ...sale('100', '19'), isWholesale: false }]);

    const summary = await get(c);
    expect(summary).toMatchObject({
      status: 'OPEN',
      dueDate: '2028-04-30',
      rows: 2,
      toCorrect: 0,
      totalHt: '9300.0000',
      totalTva: '1717.0000',
      reconciliation: {
        statementTva: '1717.0000',
        outsideTva: '19.0000',
        g50Tva: '1736.0000',
        otherYearsTva: '0.0000',
        gap: '0.0000',
      },
    });
    expect(codes(summary.checks)).toEqual(['WARNING G50_NOT_FILED 12']);
    const { items } = await rows(c);
    expect(items.map((r) => [r.lineNo, r.name, r.ht, r.tva])).toEqual([
      [1, 'Ets Ferhat', '8000.0000', '1520.0000'],
      [2, 'EURL Supérette El Yasmine', '1300.0000', '197.0000'],
    ]);
  });

  it('says what is missing, client by client, and refuses the file until it is there', async () => {
    const c = await company();
    const amounts = [sale('100', '19')];
    await record(c, await client(c, { nif: null, ai: ' ' }), '2027-03-02', amounts);
    await record(c, await client(c, { name: 'Un' }), '2027-03-02', amounts);
    await record(
      c,
      await client(c, { name: 'Deux', nif: '0009 1618 0142 277' }),
      '2027-03-02',
      amounts,
    );
    await record(
      c,
      await client(c, { nif: '12', nifState: 'STALE', rcState: 'UNVERIFIED' }),
      '2027-03-02',
      amounts,
    );
    await record(c, await client(c, { nif: '000916180142299' }), '2027-03-02', [
      sale('-100', '-19'),
    ]);
    const summary = await get(c);
    expect(codes(summary.checks)).toEqual([
      'BLOCKER NIF_MISSING 1',
      'BLOCKER NIF_SHARED 2',
      'WARNING AI_MISSING 1',
      'WARNING NIF_FORMAT 1',
      'WARNING VERIFICATION_STALE 1',
      'WARNING NEVER_VERIFIED 1',
      'WARNING NEGATIVE_TOTAL 1',
      'WARNING G50_NOT_FILED 12',
    ]);
    expect([summary.rows, summary.toCorrect, summary.toCheck]).toEqual([5, 3, 2]);
    expect((await rows(c, { filter: 'TO_CORRECT' })).items).toHaveLength(3);
    expect((await rows(c, { q: 'deux' })).items.map((r) => r.name)).toEqual(['Deux']);
    const first = await rows(c, { limit: 2 });
    const second = await rows(c, { limit: 10, cursor: first.nextCursor ?? '' });
    expect(second.items.map((r) => r.lineNo)).toEqual([3, 4, 5]);

    const blocked = {
      code: 'fiscal.checks_blocking',
      details: { params: { checks: 'NIF_MISSING,NIF_SHARED' } },
    };
    await expect(file(c)).rejects.toMatchObject(blocked);
    await expect(call(api.etat104.export, tenantContext(c, NOW), year)).rejects.toMatchObject(
      blocked,
    );
  });

  it('counts a sale in its own year when the return that carries it is from the next', async () => {
    const c = await company();
    const a = await client(c);
    for (let m = 1; m <= 12; m += 1) await fileG50(c, `2027-${String(m).padStart(2, '0')}`);
    await record(c, a, '2027-12-30', [sale('1000', '190')]);
    const { reconciliation, checks } = await get(c);
    expect(reconciliation).toMatchObject({
      statementTva: '190.0000',
      g50Tva: '0.0000',
      otherYearsTva: '190.0000',
      gap: '0.0000',
    });
    expect(checks).toEqual([]);
  });

  it('is frozen when filed, tells when the entries moved, and is corrected by a new one', async () => {
    const c = await company();
    const a = await client(c);
    await record(c, a, '2027-03-02', [sale('1000', '190')]);
    await expect(file(c, {}, new Date('2027-12-31T10:00:00Z'))).rejects.toMatchObject({
      details: { params: { checks: 'YEAR_NOT_OVER' } },
    });
    await expect(file(c, { filedOn: '2027-12-31' })).rejects.toMatchObject({
      code: 'request.invalid',
    });
    expect(await file(c)).toEqual({ status: 'FILED', filedOn: '2028-02-10' });
    await expect(file(c)).rejects.toMatchObject({ code: 'fiscal.period_filed' });

    directory.set(a.id, { ...good, name: 'Renamed later' });
    const exported = async (day: string) =>
      Buffer.from(
        (await call(api.etat104.export, tenantContext(c, new Date(day)), year)).bytes,
      ).toString('base64');
    expect(await exported('2028-03-01')).toBe(await exported('2028-04-01'));
    expect((await rows(c)).items[0]?.name).toBe(good.name);
    expect((await get(c)).checks).toEqual([]);

    await record(c, a, '2027-04-02', [sale('10', '1.90')]);
    const moved = await get(c);
    expect([moved.totalTva, codes(moved.checks)]).toEqual([
      '190.0000',
      ['WARNING FIGURES_CHANGED 1'],
    ]);
    const corrective = await call(api.etat104.rectify, tenantContext(c, NOW), {
      ...year,
      body: { reason: 'Facture oubliée' },
    });
    expect(corrective).toEqual({ status: 'OPEN', revision: 1 });
    await file(c, { reference: 'G3-2' });
    expect(await get(c)).toMatchObject({
      status: 'FILED',
      revision: 1,
      reference: 'G3-2',
      totalTva: '191.9000',
    });
    const [kept] = await t.sql(
      `SELECT total_tva::text FROM tax_statements WHERE dossier_id = $1 AND revision = 0`,
      [c.dossierId],
    );
    expect(kept).toEqual({ total_tva: '190.0000' });
  });

  it('is blocked by a broken chain, which only warns on a monthly statement', async () => {
    const c = await company();
    found = [{ code: 'CHAIN_BROKEN', severity: 'BLOCKER', count: 1, params: {} }];
    await expect(file(c)).rejects.toMatchObject({
      details: { params: { checks: 'CHAIN_BROKEN' } },
    });
    const month = { params: { month: '2027-03' } };
    const { checks } = await call(api.clientStatements.get, tenantContext(c, NOW), month);
    expect(codes(checks)).toEqual(['WARNING CHAIN_BROKEN 1']);
  });
});

describe('the monthly statements', () => {
  const month = { params: { month: '2027-03' } };

  it('list each sales invoice once, with the identity printed on it', async () => {
    const c = await company();
    const a = await client(c);
    await record(c, a, '2027-03-02', [sale('1000', '190'), { ...sale('500', '45'), rate: '9' }]);
    await record(c, a, '2027-03-01', [sale('10', '1.90')]);
    await record(c, a, '2027-04-01', [sale('70', '13.30')]);
    directory.set(a.id, { ...good, name: 'Renamed later' });
    const ctx = tenantContext(c, NOW);
    const summary = await call(api.clientStatements.get, ctx, month);
    expect(summary).toMatchObject({
      month: '2027-03',
      isRequired: true,
      dueDate: null,
      rows: 2,
      totalTva: '236.9000',
    });
    expect(codes(summary.checks)).toEqual(['WARNING DGI_NUMBER_MISSING 2']);
    const { items } = await call(api.clientStatements.rows, ctx, { ...month, query: {} });
    expect(items.map((r) => [r.documentDate, r.name, r.ht, r.tva])).toEqual([
      ['2027-03-01', good.name, '10.0000', '1.9000'],
      ['2027-03-02', good.name, '1500.0000', '235.0000'],
    ]);
    const filed = await call(api.clientStatements.file, ctx, {
      ...month,
      body: { filedOn: '2028-02-10', reference: 'X' },
    });
    expect(filed.status).toBe('FILED');
  });

  it('are not required under the rules of 2026', async () => {
    const c = await company();
    const december = { params: { month: '2026-12' } };
    const { isRequired } = await call(api.clientStatements.get, tenantContext(c, NOW), december);
    expect(isRequired).toBe(false);
  });

  it('list the purchases whose TVA is deducted, next to the G50', async () => {
    const c = await company();
    const s = await client(c);
    const buy = { kind: 'TVA_DEDUCTIBLE', source: 'PURCHASE_DOCUMENT' } as const;
    await record(c, s, '2027-03-02', [{ ...sale('1000', '190'), ...buy }]);
    await record(c, s, '2027-03-03', [
      { ...sale('9000', '1710'), ...buy, deductible: { ok: false, reason: 'CASH_OVER_LIMIT' } },
    ]);
    const ctx = tenantContext(c, NOW);
    expect(await call(api.supplierStatements.get, ctx, month)).toMatchObject({
      isRequired: true,
      dueDate: '2027-04-20',
      rows: 1,
      totalTva: '190.0000',
      checks: [],
    });
    const { name } = await call(api.supplierStatements.export, ctx, month);
    expect(name).toBe('Etat-fournisseurs-2027-03.xlsx');
  });
});
