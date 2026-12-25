import { api } from '@zaki/contracts';
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createAuditIsca } from '../modules/audit-isca/index.js';
import { nodePem, testDeps } from '../modules/audit-isca/testing/deps.js';
import { createFiscalDz, fiscalDz, g50Serializer } from '../modules/fiscal-dz/index.js';
import { createReportsExports } from '../modules/reports-exports/index.js';
import { monthsOf } from '../modules/reports-exports/pack/build.js';
import { TABLES } from '../modules/reports-exports/pack/tables.js';
import { VERIFIER_SCRIPT } from '../modules/reports-exports/pack/verifier-script.js';
import { createFiles } from '../platform/storage/index.js';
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
let isca: ReturnType<typeof createAuditIsca>;
let packs: ReturnType<typeof createReportsExports>;
let call: ReturnType<typeof caller>;
const NOW = new Date('2027-02-15T09:00:00.000Z');
const saved = new Map<string, Buffer>();

beforeAll(async () => {
  t = await createTestDatabase();
  await publishLegalRulesets(t);
  isca = createAuditIsca(testDeps(t, { serializers: [g50Serializer] }));
  const { files } = createFiles({
    db: t.db,
    store: {
      put: (key, bytes) => Promise.resolve(void saved.set(key, Buffer.from(bytes))),
      get: (key) => Promise.resolve(saved.get(key) ?? null),
      delete: () => Promise.resolve(),
      async *olderThan() {},
    },
    takeSpace: () => Promise.resolve(),
  });
  packs = createReportsExports({
    db: t.db,
    files,
    evidence: isca.evidence,
    fiscal: fiscalDz,
    pdf: null,
    fonts: () => '',
    version: '1.2.3',
  });
  call = caller(t, packs);
});
afterAll(() => t.close());

/** A company with one filed G50, one seal and a changed address. */
async function company(): Promise<TestTenant> {
  const tenant = await createTenant(t);
  await giveHomeNode(t, tenant, { publicKeyPem: nodePem });
  await t.sql(`UPDATE dossiers SET created_at = '2027-01-02' WHERE id = $1`, [tenant.dossierId]);
  const ctx = tenantContext(tenant, NOW);
  await t.db.withTenant(ctx, async (tx) => {
    const v = await isca.calls.begin(tx, dossierContext(tenant, NOW));
    await isca.calls.recordEvent(tx, v, {
      id: await newId(t),
      kind: 'RESTORE',
      details: { backup: '2027-01-03' },
      reason: 'Panne; "disque"',
    });
    const ruleset = await fiscalDz.rulesetOn(tx, '2027-01-20');
    await fiscalDz.recordTax(tx, v, [
      {
        kind: 'TVA_COLLECTED',
        source: 'SALES_DOCUMENT',
        sourceId: await newId(t),
        sourceLineKey: 'x',
        rulesetId: ruleset.id,
        tvaCode: 'TVA19',
        rate: '19',
        baseHt: '1000.10',
        taxAmount: '190.02',
        taxPointDate: '2027-01-20',
        document: { number: 'FAC-2027-000001', date: '2027-01-20' },
        partner: null,
      },
    ]);
  });
  const g50 = caller(
    t,
    createFiscalDz({
      db: t.db,
      chain: isca.calls,
      probes: [],
      clients: () => Promise.resolve(new Map()),
    }),
  );
  const params = { params: { month: '2027-01' } };
  const { version } = await g50(api.g50.markReady, ctx, { ...params, body: { version: 0 } });
  await g50(api.g50.file, ctx, {
    ...params,
    body: { version, filedOn: '2027-02-10', reference: 'JBT-1' },
  });
  const seal = isca.module.jobs?.find((j) => j.name.includes('seal'));
  await seal?.run(NOW);
  return tenant;
}

function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const zip = Buffer.from(bytes);
  const files = new Map<string, Uint8Array>();
  let at = 0;
  while (zip.readUInt32LE(at) === 0x04034b50) {
    const [packed, name] = [zip.readUInt32LE(at + 18), zip.readUInt16LE(at + 26)];
    const start = at + 30 + name;
    files.set(
      zip.toString('utf8', at + 30, start),
      new Uint8Array(inflateRawSync(zip.subarray(start, start + packed))),
    );
    at = start + packed;
  }
  return files;
}

interface Verdict {
  readonly manifestHash: string;
  readonly checks: {
    readonly id: string;
    readonly state: string;
    readonly count: number;
    readonly problems: { readonly code: string }[];
  }[];
}
/** Runs the program of verifier.html as a browser would, with none of our code around it. */
async function offline(files: Map<string, Uint8Array>): Promise<Verdict> {
  const verify = runInNewContext(`${VERIFIER_SCRIPT}; zakiVerify`, {
    TextDecoder,
    TextEncoder,
  }) as (files: Map<string, Uint8Array>, check: unknown) => Promise<Verdict>;
  return verify(files, (key: string, bytes: Uint8Array, signature: string) =>
    Promise.resolve(
      verifySignature(null, bytes, createPublicKey(key), Buffer.from(signature, 'base64url')),
    ),
  );
}
const outcome = (v: Verdict) => v.checks.map((c) => [c.id, c.state, c.count]);
const codes = (v: Verdict) => v.checks.flatMap((c) => c.problems.map((p) => `${c.id} ${p.code}`));
const textOf = (files: Map<string, Uint8Array>, path: string) =>
  Buffer.from(files.get(path) ?? []).toString('utf8');

async function build(c: TestTenant, now = NOW) {
  const ctx = tenantContext(c, now);
  const { id } = await call(api.auditPacks.request, ctx, {
    body: { periodStart: '2027-01-01', periodEnd: '2027-02-15' },
  });
  await packs.jobs?.[0]?.run(now);
  const pack = await call(api.auditPacks.get, ctx, { params: { id } });
  return { pack, ctx, id };
}

it('names every column that the database gives', async () => {
  const c = await company();
  // Each query runs, and lines that exist have as many cells as columns.
  await t.db.withTenant(c, async (tx) => {
    for (const table of TABLES) {
      const rows = await table.rows(tx, c, new Date('2027-01-01'), new Date('2027-12-31'));
      for (const row of rows) expect(row.cells, table.path).toHaveLength(table.columns.length);
      expect(new Set(table.columns.map((x) => x.name)).size, table.path).toBe(table.columns.length);
    }
  });
});

it('is a ZIP that anyone can check without our software', async () => {
  const { pack, ctx, id } = await build(await company());
  expect(pack).toMatchObject({
    status: 'READY',
    recordsCount: 2,
    retainUntil: '2037-12-31',
    requestedBy: 'Tenant Owner',
  });
  const answer = await call(api.auditPacks.file, ctx, { params: { id } });
  expect(answer.name).toMatch(/^Dossier-controle-\d+-2027-01-01-2027-02-15\.zip$/);
  expect(createHash('sha256').update(answer.bytes).digest('hex')).toBe(pack.file?.sha256);

  const files = unzip(answer.bytes);
  const verdict = await offline(files);
  expect(codes(verdict)).toEqual([]);
  expect(verdict.manifestHash).toBe(pack.manifestSha256);
  expect(outcome(verdict)).toEqual([
    ['files', 'ok', files.size - 2],
    ['signature', 'ok', 1],
    ['chain', 'ok', 2],
    ['seals', 'ok', 1],
    ['rows', 'ok', 14],
  ]);
  for (const table of TABLES) {
    expect(files.has(`${table.path}.csv`)).toBe(true);
    expect(files.has(`${table.path}.xlsx`)).toBe(true);
  }
  expect(textOf(files, '05_fiscal/tva_ecritures.csv')).toContain(';1000.1000;190.0200;');
  expect(textOf(files, '08_documentation/dictionnaire.csv')).toContain(
    '"05_fiscal/tva_ecritures.csv";"taxe"',
  );
  expect(textOf(files, '06_regles/legal_rulesets.json')).toContain('"code": "DZ-2027"');
  expect(textOf(files, 'README_FR.html')).toContain('Dossier de contrôle fiscal');
});

it('shows every kind of tampering in the offline check', async () => {
  const { ctx, id } = await build(await company());
  const { bytes } = await call(api.auditPacks.file, ctx, { params: { id } });
  const CHAIN = '07_integrite/chaines.jsonl';
  const after = async (change: (files: Map<string, Uint8Array>) => void) => {
    const files = unzip(bytes);
    change(files);
    return codes(await offline(files));
  };
  const edit =
    (path: string, from: string | RegExp, to: string) => (files: Map<string, Uint8Array>) =>
      void files.set(path, Buffer.from(textOf(files, path).replace(from, to), 'utf8'));

  expect(await after(edit('05_fiscal/tva_ecritures.csv', '190.0200', '19.0000'))).toEqual([
    'files CHANGED',
  ]);
  expect(await after((files) => files.delete('05_fiscal/g50.csv'))).toEqual(['files MISSING']);
  expect(await after((files) => files.set('extra.csv', new Uint8Array()))).toEqual(['files ADDED']);
  expect(await after(edit('manifest.json', '"1.2.3"', '"9.9.9"'))).toEqual(['signature SIGNATURE']);
  expect(await after(edit(CHAIN, 'Panne', 'Vol'))).toEqual([
    'files CHANGED',
    'chain TEXT',
    'chain RECORD',
  ]);
  // The first record is gone: the next one no longer follows.
  expect(await after(edit(CHAIN, /^.*\n/, ''))).toEqual([
    'files CHANGED',
    'chain SEQUENCE',
    'chain PREV',
  ]);
  expect(await after(edit(CHAIN, /[^\n]*\n$/, ''))).toContain('chain END');
  expect(await after(edit('07_integrite/sceaux.csv', /2027-02-15T/, '2027-02-14T'))).toEqual([
    'files CHANGED',
    'seals SEAL',
  ]);
});

it('is made even when the chain is broken, and says so first', async () => {
  const c = await company();
  await t.sql(
    `BEGIN; SET LOCAL session_replication_role = replica;
     UPDATE g50_filings SET total_payable = total_payable + 1, other_payable = other_payable + 1
      WHERE dossier_id = '${c.dossierId}'; COMMIT`,
  );
  const { pack, ctx, id } = await build(c);
  expect(pack.status).toBe('READY');
  const files = unzip((await call(api.auditPacks.file, ctx, { params: { id } })).bytes);
  expect(textOf(files, '07_integrite/rapport.html')).toMatch(/1 anomalie trouvée/);
  expect(textOf(files, 'README_FR.html')).toContain('Des anomalies ont été trouvées');
});

it('refuses a period too long or to come, and builds the same one only once', async () => {
  const c = await company();
  const ctx = tenantContext(c, NOW);
  const ask = (periodStart: string, periodEnd: string) =>
    call(api.auditPacks.request, ctx, { body: { periodStart, periodEnd } });
  await expect(ask('2025-01-01', '2026-12-31')).rejects.toMatchObject({ code: 'request.invalid' });
  await expect(ask('2027-01-01', '2027-02-16')).rejects.toMatchObject({ code: 'request.invalid' });
  const first = await ask('2027-01-01', '2027-01-31');
  expect((await ask('2027-01-01', '2027-01-31')).id).toBe(first.id);
  await expect(call(api.auditPacks.file, ctx, { params: { id: first.id } })).rejects.toMatchObject({
    code: 'resource.not_found',
  });
  const other = tenantContext(await company(), NOW);
  await expect(call(api.auditPacks.get, other, { params: { id: first.id } })).rejects.toMatchObject(
    { code: 'resource.not_found' },
  );
  const list = await call(api.auditPacks.list, ctx, { query: {} });
  expect(list.items.map((p) => p.id)).toEqual([first.id]);
});

it('takes up a pack whose worker died, but only once', async () => {
  const c = await company();
  const ctx = tenantContext(c, NOW);
  const { id } = await call(api.auditPacks.request, ctx, {
    body: { periodStart: '2027-01-01', periodEnd: '2027-01-31' },
  });
  const died = (error: string | null) =>
    t.sql(
      `UPDATE audit_exports SET status = 'RUNNING', error = $2, updated_at = '2026-01-01' WHERE id = $1`,
      [id, error],
    );
  const status = async () => (await call(api.auditPacks.get, ctx, { params: { id } })).status;
  await died(null);
  await packs.jobs?.[0]?.run(NOW);
  expect(await status()).toBe('READY');
  await died('The first attempt was interrupted');
  await packs.jobs?.[0]?.run(NOW);
  expect(await status()).toBe('FAILED');
});

it('cuts a period into months', () => {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  expect(monthsOf('2027-01-15', '2027-03-02').map((m) => [day(m.from), day(m.to)])).toEqual([
    ['2027-01-15', '2027-01-31'],
    ['2027-02-01', '2027-02-28'],
    ['2027-03-01', '2027-03-02'],
  ]);
});
