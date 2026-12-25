import { canonicalize, chainGenesis, nextEntry } from '@zaki/fiscal-engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../../platform/kernel/index.js';
import {
  createTenant,
  createTestDatabase,
  dossierContext,
  giveHomeNode,
  newId,
  type TestDatabase,
  type TestTenant,
} from '../../../testing/index.js';
import { createAuditIsca, type OwnNode } from '../index.js';
import { testDeps } from '../testing/deps.js';

const NOW = new Date('2027-01-04T08:15:30.120Z');
const later = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.close());

const server = (own: OwnNode) => createAuditIsca(testDeps(t, { own }));
const cloud = () => server({ kind: 'CLOUD' });

async function company(): Promise<TestTenant & { nodeId: string }> {
  const tenant = await createTenant(t);
  return { ...tenant, nodeId: await giveHomeNode(t, tenant) };
}

/** A chain event is the smallest record that can be chained. */
const event = async (tx: TenantTx, v: ValidationScope, calls = cloud().calls) =>
  calls.recordEvent(tx, v, {
    id: await newId(t),
    kind: 'RESTORE',
    details: { backup: '2027-01-03' },
    reason: 'Test',
  });
const validate = (ctx: DossierContext, module = cloud()) =>
  t.db.withTenant(ctx, async (tx) => event(tx, await module.calls.begin(tx, ctx), module.calls));

const defects = (tenantId: string, chainId: string) =>
  t.sql('SELECT * FROM zaki_verify_chain($1, $2)', [tenantId, chainId]);

describe('begin and append', () => {
  it('creates the chain on first use, once, when many validations start together', async () => {
    const tenant = await company();
    const stamps = await Promise.all(
      Array.from({ length: 20 }, () => validate(dossierContext(tenant, NOW))),
    );
    expect(new Set(stamps.map((s) => s.chainId)).size).toBe(1);
    expect(stamps.map((s) => Number(s.sequenceNo)).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    const [first] = stamps;
    expect(await defects(tenant.tenantId, first?.chainId ?? '')).toEqual([]);
    const start = stamps.find((s) => s.sequenceNo === 1n);
    expect(start?.prevHash).toBe(chainGenesis({ ...tenant, chainId: start?.chainId ?? '' }));
  });

  it('may begin twice in one transaction', async () => {
    const tenant = await company();
    const ctx = dossierContext(tenant, NOW);
    await t.db.withTenant(ctx, async (tx) => {
      const first = await cloud().calls.begin(tx, ctx);
      expect(await cloud().calls.begin(tx, ctx)).toEqual(first);
    });
  });

  it('leaves no trace of a validation that fails', async () => {
    const tenant = await company();
    const ctx = dossierContext(tenant, NOW);
    await validate(ctx);
    await expect(
      t.db.withTenant(ctx, async (tx) => {
        await event(tx, await cloud().calls.begin(tx, ctx));
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect((await validate(ctx)).sequenceNo).toBe(2n);
  });

  it('refuses an entry without its row', async () => {
    const tenant = await company();
    const ctx = dossierContext(tenant, NOW);
    await expect(
      t.db.withTenant(ctx, async (tx) => {
        const v = await cloud().calls.begin(tx, ctx);
        await cloud().calls.append(tx, v, {
          type: 'CHAIN_EVENT',
          id: await newId(t),
          documentNumber: null,
          payload: { schema: 'chain_event.v1' },
        });
      }),
    ).rejects.toThrow(/ROW_MISSING/);
  });

  it('keeps companies apart', async () => {
    const [a, b] = [await company(), await company()];
    expect((await validate(dossierContext(a, NOW))).sequenceNo).toBe(1n);
    expect((await validate(dossierContext(b, NOW))).sequenceNo).toBe(1n);
    const mixed = { ...dossierContext(a, NOW), dossierId: b.dossierId };
    await expect(validate(mixed)).rejects.toMatchObject({ code: 'resource.not_found' });
  });

  it('counts the records before an instant', async () => {
    const tenant = await company();
    for (const s of [0, 60, 120]) await validate(dossierContext(tenant, later(s)));
    const ctx = dossierContext(tenant, later(180));
    await t.db.withTenant(ctx, async (tx) => {
      const v = await cloud().calls.begin(tx, ctx);
      expect(await cloud().calls.position(tx, v)).toBe(3n);
      expect(await cloud().calls.position(tx, v, later(60))).toBe(1n);
      expect(await cloud().calls.position(tx, v, NOW)).toBe(0n);
    });
    expect(await cloud().lastRecordedAt(tenant.tenantId)).toEqual(later(120));
  });
});

describe('which server may validate', () => {
  it('refuses a company without a node, or closed for good', async () => {
    const tenant = await createTenant(t);
    const ctx = dossierContext(tenant, NOW);
    await expect(validate(ctx)).rejects.toMatchObject({ code: 'fiscal.node_missing' });
    await giveHomeNode(t, tenant);
    const { chainId } = await validate(ctx);
    await t.sql(`UPDATE isca_chains SET status = 'CLOSED', closed_at = now() WHERE id = $1`, [
      chainId,
    ]);
    await expect(validate(ctx)).rejects.toMatchObject({ code: 'audit.chain_not_active' });
  });

  it('lets a local server validate its own companies and no others', async () => {
    const tenant = await createTenant(t);
    const key = await giveHomeNode(t, tenant, { kind: 'LOCAL_SERVER' });
    const ctx = dossierContext(tenant, NOW);
    const local = (nodeId: string) => server({ kind: 'LOCAL_SERVER', nodeId });
    await expect(validate(ctx)).rejects.toMatchObject({ code: 'fiscal.wrong_node' });
    await expect(validate(ctx, local(await newId(t)))).rejects.toMatchObject({
      code: 'fiscal.wrong_node',
    });
    expect((await validate(ctx, local(key))).sequenceNo).toBe(1n);

    const back = dossierContext(tenant, later(-3600));
    await expect(validate(back, local(key))).rejects.toMatchObject({ code: 'audit.clock_behind' });
    // Two requests that crossed on their way.
    await validate(dossierContext(tenant, later(-1)), local(key));
  });
});

describe('a company that moves to another server', () => {
  it('closes the old chain and names its end in the new one', async () => {
    const tenant = await company();
    const ctx = dossierContext(tenant, NOW);
    const old = await validate(ctx);
    await t.sql(`UPDATE sync_nodes SET status = 'RETIRED', code = 'OLD' WHERE id = $1`, [
      tenant.nodeId,
    ]);
    const nodeId = await giveHomeNode(t, tenant, { kind: 'LOCAL_SERVER' });
    const { calls } = server({ kind: 'LOCAL_SERVER', nodeId });
    const stamp = await t.db.withTenant(ctx, (tx) =>
      calls.takeOver(tx, ctx, { nodeId: tenant.nodeId, reason: 'RESTORED' }),
    );
    expect(stamp.sequenceNo).toBe(1n);
    const [row] = await t.sql<{ canonical_text: string }>(
      'SELECT canonical_text FROM isca_chain_entries WHERE chain_id = $1',
      [stamp.chainId],
    );
    expect(JSON.parse(row?.canonical_text ?? '')).toMatchObject({
      kind: 'RESTORE',
      details: {
        previous_node_id: tenant.nodeId,
        previous_chain: {
          chain_id: old.chainId,
          sequence_no: '1',
          record_hash: old.recordHash,
        },
      },
    });
    const [chain] = await t.sql('SELECT status FROM isca_chains WHERE id = $1', [old.chainId]);
    expect(chain?.status).toBe('CLOSED');
  });
});

describe('records made by a van', () => {
  async function van(tenant: TestTenant) {
    const node = await t.insert('sync_nodes', {
      tenant_id: tenant.tenantId,
      id: await newId(t),
      code: 'V03',
      name: 'Van 3',
      kind: 'VAN_DEVICE',
      status: 'ACTIVE',
      public_key: 'van',
    });
    return String(node.id);
  }

  it('stores them unchanged and refuses anything that does not follow', async () => {
    const tenant = await company();
    const nodeId = await van(tenant);
    const ctx = dossierContext(tenant, later(3600));
    const { calls } = cloud();
    const opened = await t.db.withTenant(ctx, (tx) => calls.openDeviceChain(tx, ctx, nodeId));
    expect(opened.genesisHash).toBe(chainGenesis({ ...tenant, nodeId, chainId: opened.chainId }));

    const id = await newId(t);
    const entry = nextEntry(
      { chainId: opened.chainId, sequenceNo: '0', recordHash: opened.genesisHash },
      {
        recordType: 'chain_event',
        recordId: id,
        occurredAt: NOW.toISOString(),
        payload: { schema: 'chain_event.v1', id },
      },
    );
    const link = { ...entry, documentNumber: null, signature: 'signed' };
    const store = (l: typeof link) =>
      t.db.withTenant(ctx, async (tx) => {
        const device = await calls.deviceScope(tx, ctx, nodeId, new Date(l.occurredAt));
        expect(device).toMatchObject({ nodeId, fiscalDate: '2027-01-04' });
        const stamp = await calls.importEntry(tx, device, l);
        await tx.iscaChainEvent.create({
          data: {
            tenantId: ctx.tenantId,
            dossierId: ctx.dossierId,
            id,
            kind: 'RESTORE',
            details: {},
            reason: 'Van',
            chainId: stamp.chainId,
            sequenceNo: stamp.sequenceNo,
            prevHash: stamp.prevHash,
            recordHash: stamp.recordHash,
          },
        });
        return stamp;
      });

    const broken = { code: 'audit.link_broken' };
    const changed = canonicalize({ schema: 'chain_event.v1', id, amount: '1' });
    await expect(store({ ...link, canonicalText: changed })).rejects.toMatchObject(broken);
    await expect(store({ ...link, sequenceNo: '2' })).rejects.toMatchObject(broken);
    await expect(store({ ...link, prevHash: 'f'.repeat(64) })).rejects.toMatchObject(broken);
    await expect(store({ ...link, occurredAt: later(1).toISOString() })).rejects.toMatchObject(
      broken,
    );

    expect(await store(link)).toMatchObject({ sequenceNo: 1n, recordHash: entry.recordHash });
    await expect(store(link)).rejects.toMatchObject(broken);
    const [row] = await t.sql('SELECT * FROM isca_chain_entries WHERE record_id = $1', [id]);
    expect(row).toMatchObject({
      canonical_text: entry.canonicalText,
      signature: 'signed',
      occurred_at: NOW,
    });
    expect(await defects(tenant.tenantId, opened.chainId)).toEqual([]);
  });
});
