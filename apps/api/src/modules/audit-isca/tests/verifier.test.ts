import { nextEntry, sealHash, sha256Hex } from '@zaki/fiscal-engine';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTenant,
  createTestDatabase,
  dossierContext,
  giveHomeNode,
  newId,
  type TestDatabase,
  type TestTenant,
} from '../../../testing/index.js';
import { createAuditIsca } from '../index.js';
import { declarationCheck, sealDaily, verifyDaily } from '../integrity.js';
import { seal } from '../seals.js';
import { chainEvents } from '../events.js';
import { nodePem, testDeps } from '../testing/deps.js';
import { verifyCompany } from '../verifier.js';

const NOW = new Date('2027-01-04T08:15:30.120Z');
const after = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

let t: TestDatabase;
let tenant: TestTenant;
let chainId: string;
/** Ids of the five records of the chain. */
let ids: string[];

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.close());

const deps = () => testDeps(t, { serializers: [chainEvents] });

async function record(who: TestTenant, seconds: number): Promise<string> {
  const { calls } = createAuditIsca(testDeps(t));
  const ctx = dossierContext(who, after(seconds));
  return t.db.withTenant(ctx, async (tx) => {
    const id = await newId(t);
    await calls.recordEvent(tx, await calls.begin(tx, ctx), {
      id,
      kind: 'RESTORE',
      details: { amount: `${seconds}.0000` },
      reason: `Reason ${seconds}`,
    });
    return id;
  });
}

beforeEach(async () => {
  tenant = await createTenant(t);
  await giveHomeNode(t, tenant, { publicKeyPem: nodePem });
  ids = [];
  for (let i = 1; i <= 5; i += 1) ids.push(await record(tenant, i));
  const [chain] = await t.sql<{ id: string }>('SELECT id FROM isca_chains WHERE tenant_id = $1', [
    tenant.tenantId,
  ]);
  chainId = chain?.id ?? '';
});

/** What a server administrator can do: switch every protection off, then write. */
const tamper = (sql: string) =>
  t.sql(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT`);
const entry = (n: number) => `chain_id = '${chainId}' AND sequence_no = ${n}`;

const verify = () => verifyCompany(deps(), tenant, { now: after(60), userId: null });
async function findings() {
  const [report] = await verify();
  const list = report?.findings as unknown as { code: string; sequenceNo: string | null }[];
  expect(report?.result).toBe(list.length === 0 ? 'VALID' : 'BROKEN');
  return list.map((f) => `${f.code}@${f.sequenceNo ?? '-'}`);
}

describe('an intact company', () => {
  it('is valid, and the report says what was compared', async () => {
    const [report] = await verify();
    expect(report).toMatchObject({
      result: 'VALID',
      fromSequenceNo: 1n,
      toSequenceNo: 5n,
      firstBrokenSequenceNo: null,
      findingsCount: 0,
      comparedTypes: ['CHAIN_EVENT'],
    });
  });
});

describe('somebody with full access to the database', () => {
  it('changes a hashed text', async () => {
    await tamper(
      `UPDATE isca_chain_entries SET canonical_text = replace(canonical_text, '3.0000', '9.0000') WHERE ${entry(3)}`,
    );
    expect(await findings()).toEqual(['PAYLOAD_MISMATCH@3', 'ROW_MISMATCH@3']);
  });

  it('changes a text and its payload hash', async () => {
    await tamper(
      `UPDATE isca_chain_entries SET canonical_text = '{}', payload_hash = zaki_sha256('{}') WHERE ${entry(3)}`,
    );
    expect(await findings()).toEqual(['RECORD_MISMATCH@3', 'ROW_MISMATCH@3']);
  });

  it('changes one field of the row: the report names it', async () => {
    await tamper(
      `UPDATE isca_chain_events SET details = '{"amount": "1.0000"}' WHERE id = '${ids[1]}'`,
    );
    const [report] = await verify();
    expect(report?.firstBrokenSequenceNo).toBe(2n);
    expect(report?.findings).toEqual([
      {
        code: 'ROW_MISMATCH',
        sequenceNo: '2',
        recordType: 'chain_event',
        recordId: ids[1],
        detail: { field: 'details.amount', expected: '"2.0000"', found: '"1.0000"' },
      },
    ]);
  });

  it('deletes an entry in the middle, or the last one, with its row', async () => {
    await tamper(
      `DELETE FROM isca_chain_entries WHERE ${entry(3)}; DELETE FROM isca_chain_events WHERE id = '${ids[2]}'`,
    );
    expect(await findings()).toEqual(['SEQ_GAP@4', 'PREV_MISMATCH@4']);
    await tamper(
      `DELETE FROM isca_chain_entries WHERE ${entry(5)}; DELETE FROM isca_chain_events WHERE id = '${ids[4]}'`,
    );
    expect(await findings()).toEqual(['SEQ_GAP@4', 'PREV_MISMATCH@4', 'HEAD_MISMATCH@5']);
  });

  it('deletes a row, or slips one in', async () => {
    await tamper(`DELETE FROM isca_chain_events WHERE id = '${ids[3]}'`);
    expect(await findings()).toEqual(['ROW_MISSING@4']);
    await tamper(
      `INSERT INTO isca_chain_events (tenant_id, dossier_id, id, kind, details, reason, created_at)
       VALUES ('${tenant.tenantId}', '${tenant.dossierId}', uuidv7(), 'RESTORE', '{}', 'x', now())`,
    );
    expect((await findings()).sort()).toEqual(['ROW_MISSING@4', 'ROW_UNCHAINED@-']);
  });

  it('removes parts of a record: it is reported, and the others are still checked', async () => {
    await tamper(
      `UPDATE isca_chain_events SET details = '{"amount": "1.0000"}' WHERE id = '${ids[3]}'`,
    );
    const lost = {
      ...chainEvents,
      payloads: (tx: Parameters<typeof chainEvents.payloads>[0], wanted: readonly string[]) =>
        wanted.includes(ids[1] ?? '')
          ? Promise.reject(new Error('The seller is gone'))
          : chainEvents.payloads(tx, wanted),
    };
    const [report] = await verifyCompany(testDeps(t, { serializers: [lost] }), tenant, {
      now: after(60),
      userId: null,
    });
    expect(report?.result).toBe('BROKEN');
    expect(report?.findings).toMatchObject([
      { code: 'ROW_MISMATCH', sequenceNo: '2', detail: { found: 'The seller is gone' } },
      { code: 'ROW_MISMATCH', sequenceNo: '4', detail: { field: 'details.amount' } },
    ]);
  });

  it('removes a whole chain with all it held: the seal still names it', async () => {
    await t.db.withTenant(tenant, (tx) => seal(tx, deps(), tenant.tenantId, after(10)));
    await tamper(
      `UPDATE isca_chains SET id = uuidv7(), head_sequence_no = 0, head_hash = genesis_hash WHERE id = '${chainId}';
       DELETE FROM isca_chain_entries WHERE chain_id = '${chainId}';
       DELETE FROM isca_chain_events WHERE tenant_id = '${tenant.tenantId}'`,
    );
    expect(await findings()).toEqual(['SEAL_MISMATCH@-']);
  });

  it('removes only the chain: no check can pass, and no return can be filed', async () => {
    await tamper(`DELETE FROM isca_chains WHERE id = '${chainId}'`);
    await expect(verify()).rejects.toMatchObject({ code: 'audit.chain_missing' });
    const checks = await t.db.withTenant(tenant, (tx) =>
      declarationCheck(tx, { dossierId: tenant.dossierId, now: after(60) }),
    );
    expect(checks).toMatchObject([{ code: 'CHAIN_BROKEN', severity: 'BLOCKER' }]);
  });

  it('cannot keep other customers from being checked', async () => {
    const other = await createTenant(t);
    await giveHomeNode(t, other, { publicKeyPem: nodePem });
    await record(other, 1);
    await tamper(`DELETE FROM isca_chains WHERE id = '${chainId}'`);
    const jobs = {
      ...deps(),
      tenants: () => Promise.resolve([tenant.tenantId, other.tenantId]),
    };
    await expect(verifyDaily(jobs, after(3600))).rejects.toThrow('Some customers');
    const done = await t.sql('SELECT 1 FROM chain_verifications WHERE tenant_id = $1', [
      other.tenantId,
    ]);
    expect(done).toHaveLength(1);
  });

  it('swaps two entries', async () => {
    await tamper(
      `UPDATE isca_chain_entries SET sequence_no = 99 WHERE ${entry(2)};
       UPDATE isca_chain_entries SET sequence_no = 2 WHERE ${entry(3)};
       UPDATE isca_chain_entries SET sequence_no = 3 WHERE ${entry(99)}`,
    );
    const found = await findings();
    expect(found).toEqual(
      expect.arrayContaining(['PREV_MISMATCH@2', 'RECORD_MISMATCH@2', 'RECORD_MISMATCH@3']),
    );
  });

  it('rewrites the whole chain with correct hashes: only the seal still knows', async () => {
    await t.db.withTenant(tenant, (tx) => seal(tx, deps(), tenant.tenantId, after(10)));
    expect(await findings()).toEqual([]);

    const rows = await t.sql<{
      sequence_no: string;
      record_id: string;
      canonical_text: string;
      occurred_at: Date;
      genesis_hash: string;
    }>(
      `SELECT e.sequence_no, e.record_id, e.canonical_text, e.occurred_at, c.genesis_hash
         FROM isca_chain_entries e JOIN isca_chains c ON c.id = e.chain_id
        WHERE e.chain_id = $1 ORDER BY e.sequence_no`,
      [chainId],
    );
    let prev = { chainId, sequenceNo: '0', recordHash: rows[0]?.genesis_hash ?? '' };
    const writes: string[] = [];
    for (const r of rows) {
      const payload = JSON.parse(r.canonical_text) as { details: { amount: string } };
      if (r.sequence_no === '2') payload.details.amount = '1.0000';
      const e = nextEntry(prev, {
        recordType: 'chain_event',
        recordId: r.record_id,
        occurredAt: r.occurred_at.toISOString(),
        payload,
      });
      const stamp = `prev_hash = '${e.prevHash}', record_hash = '${e.recordHash}'`;
      writes.push(
        `UPDATE isca_chain_entries SET canonical_text = '${e.canonicalText}', payload_hash = '${e.payloadHash}', ${stamp} WHERE ${entry(Number(r.sequence_no))}`,
        `UPDATE isca_chain_events SET details = '${JSON.stringify(payload.details)}', ${stamp} WHERE id = '${r.record_id}'`,
        `UPDATE isca_chains SET head_hash = '${e.recordHash}' WHERE id = '${chainId}'`,
      );
      prev = { chainId, ...e };
    }
    await tamper(writes.join(';'));
    expect(await findings()).toEqual(['SEAL_MISMATCH@5']);
  });
});

describe('tenant seals', () => {
  const sealAt = (seconds: number) =>
    t.db.withTenant(tenant, (tx) => seal(tx, deps(), tenant.tenantId, after(seconds)));

  it('follow each other, and are skipped when nothing was recorded', async () => {
    expect((await sealAt(10))?.sealNo).toBe(1n);
    expect(await sealAt(20)).toBeNull();
    await record(tenant, 30);
    const [a, b] = await Promise.all([sealAt(40), sealAt(40)]);
    expect([a, b].filter((s) => s !== null).map((s) => s.sealNo)).toEqual([2n]);
    expect(await findings()).toEqual([]);
  });

  it('cannot be signed by somebody else', async () => {
    await sealAt(10);
    const heads = '[]';
    const [last] = await t.sql<{ prev_hash: string; sealed_at: Date }>(
      'SELECT prev_hash, sealed_at FROM isca_tenant_seals WHERE tenant_id = $1',
      [tenant.tenantId],
    );
    const forged = sealHash({
      tenantId: tenant.tenantId,
      sealNo: '1',
      prevSealHash: last?.prev_hash ?? '',
      sealedAt: last?.sealed_at.toISOString() ?? '',
      headsHash: sha256Hex(heads),
    });
    await tamper(
      `UPDATE isca_tenant_seals SET heads_text = '${heads}', heads_hash = zaki_sha256('${heads}'), seal_hash = '${forged}' WHERE tenant_id = '${tenant.tenantId}'`,
    );
    expect(await findings()).toEqual(['SIGNATURE_INVALID@-']);
  });

  it('are made once a day by the daily job, with the check of what changed', async () => {
    const jobs = { ...deps(), tenants: () => Promise.resolve([tenant.tenantId]) };
    const count = async (table: string) =>
      Number(
        (
          await t.sql(`SELECT count(*) AS n FROM ${table} WHERE tenant_id = $1`, [tenant.tenantId])
        )[0]?.n,
      );
    const run = async (seconds: number) => {
      await sealDaily(jobs, after(seconds));
      await verifyDaily(jobs, after(seconds));
      return [await count('isca_tenant_seals'), await count('chain_verifications')];
    };
    const day = 86_400;
    expect(await run(3600)).toEqual([1, 1]);
    await record(tenant, 7200);
    expect(await run(7300)).toEqual([1, 1]);
    expect(await run(day + 3600)).toEqual([2, 2]);
    expect(await run(2 * day + 3600)).toEqual([2, 2]);
    // A quiet company is checked again after a week.
    expect(await run(7 * day + 3600)).toEqual([2, 2]);
    expect(await run(8 * day + 3600)).toEqual([2, 3]);
  });
});

describe('numbers and dates', () => {
  it('finds a hole at the start, in the middle and at the end, and a date that goes back', async () => {
    const warehouse = await t.insert('warehouses', {
      tenant_id: tenant.tenantId,
      dossier_id: tenant.dossierId,
      id: await newId(t),
      code: 'D1',
      name: 'Depot',
    });
    const seriesId = await newId(t);
    const count = (n: number, day: string) =>
      `INSERT INTO inventory_counts (tenant_id, dossier_id, id, number, series_id, number_value, warehouse_id, count_date)
       VALUES ('${tenant.tenantId}', '${tenant.dossierId}', uuidv7(), 'INV-2027-00000${n}', '${seriesId}', ${n}, '${String(warehouse.id)}', '2027-01-${day}')`;
    await tamper(
      [
        `INSERT INTO numbering_series (tenant_id, dossier_id, id, document_type, fiscal_year, prefix, owner_node_id, last_value)
         SELECT tenant_id, id, '${seriesId}', 'INVENTORY_COUNT', 2027, 'INV', home_node_id, 7 FROM dossiers WHERE id = '${tenant.dossierId}'`,
        count(2, '04'),
        count(3, '03'),
        count(5, '05'),
      ].join(';'),
    );
    const [report] = await verify();
    const found = report?.findings as unknown as { code: string; detail: Record<string, string> }[];
    expect(found.map((f) => [f.code, f.detail.missing_from ?? f.detail.date]).sort()).toEqual([
      ['DATE_REGRESSION', '2027-01-03'],
      ['NUMBER_GAP', 'INV-2027-000001'],
      ['NUMBER_GAP', 'INV-2027-000004'],
      ['NUMBER_GAP', 'INV-2027-000006'],
    ]);
  });
});
