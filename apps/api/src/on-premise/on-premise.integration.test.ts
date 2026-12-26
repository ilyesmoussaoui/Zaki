import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { App } from '../app.js';
import { applyChanges, sealChanges } from '../modules/node-sync/repository.js';
import { dossierContext, newId, type TestDatabase } from '../testing/index.js';
import { startWorld, type World } from './world.js';

let w: World;
beforeAll(async () => {
  w = await startWorld();
}, 60_000);
afterAll(() => w.close());

type Customer = Awaited<ReturnType<World['customer']>>;

/** One legal record: an entry in the hash chain of the machine that writes. */
const record = (t: TestDatabase, app: App, who: Customer, now = new Date()) => {
  const ctx = dossierContext(who, now);
  return t.db.withTenant(ctx, async (tx) => {
    const scope = await app.auditIsca.begin(tx, ctx);
    return app.auditIsca.recordEvent(tx, scope, {
      id: await newId(t),
      kind: 'RESTORE',
      details: { note: 'فاتورة', amount: '1234.5600' },
      reason: 'Test',
    });
  });
};
const partner = ({ tenantId }: Customer, code: string) => ({
  ...{ tenantId, code },
  legalName: `EURL ${code}`,
  isCustomer: true,
});
const addPartner = async (t: TestDatabase, who: Customer, code: string) =>
  t.db.withTenant(who, (tx) => tx.partner.create({ data: partner(who, code) }));
const partners = (t: TestDatabase, who: Customer) =>
  t
    .sql<{ code: string }>('SELECT code FROM partners WHERE tenant_id = $1 ORDER BY code', [
      who.tenantId,
    ])
    .then((rows) => rows.map((row) => row.code));
/** Every replicated table of the customer, as text, without what each side keeps for itself. */
async function contentOf(t: TestDatabase, who: Customer): Promise<Record<string, string>> {
  const tables = await t.sql<{ name: string }>('SELECT zaki_replicated_tables() AS name');
  const all: Record<string, string> = {};
  for (const { name } of tables) {
    const [row] = await t.sql<{ content: string | null }>(
      `SELECT string_agg((to_jsonb(x) - (zaki_replication_rule('${name}')).own_columns)::text, E'\\n'
                         ORDER BY to_jsonb(x)::text) AS content
         FROM "${name}" x WHERE tenant_id = $1 ${name === 'sync_nodes' ? "AND kind = 'VAN_DEVICE'" : ''}
          ${name === 'audit_logs' ? 'AND false' : ''}`,
      [who.tenantId],
    );
    if (row?.content) all[name] = row.content;
  }
  return all;
}

describe('a customer who moves from the cloud to their own server', () => {
  let who: Customer;
  let server: Awaited<ReturnType<World['machine']>>;
  let running: Awaited<ReturnType<(typeof server)['start']>>;
  let serverId: string;

  it('is activated with a code, and receives everything recorded before', async () => {
    who = await w.customer();
    await addPartner(w.t, who, 'C001');
    await record(w.t, w.cloudApp, who);
    await record(w.t, w.cloudApp, who);
    const before = await contentOf(w.t, who);

    server = await w.machine();
    expect(await server.open()).toEqual({ state: 'NEW' });
    const registered = await w.register(who.tenantId);
    ({ serverId } = registered);
    expect(await server.activate({ code: registered.code.toLowerCase() })).toBeNull();

    running = await server.start();
    expect(running.identity).toMatchObject({ tenantId: who.tenantId, nodeId: serverId });
    expect(await partners(server.t, who)).toEqual(['C001']);
    const after = await contentOf(server.t, who);
    expect(after.partners).toBe(before.partners);
    expect(after.users).toBe(before.users);
    const [dossier] = await server.t.sql<{ share_capital: string; phone: string }>(
      'SELECT share_capital::text, phone FROM dossiers',
    );
    expect(dossier).toEqual({ share_capital: '1000000.1234', phone: '021 00 00 00' });
  }, 60_000);

  it('keeps the vendor’s private notes out of the customer’s server', async () => {
    const [tenant] = await server.t.sql('SELECT internal_notes, preset_id FROM tenants');
    expect(tenant).toEqual({ internal_notes: null, preset_id: null });
  });

  it('continues with a chain of its own, tied to the end of the old one', async () => {
    const stamp = await record(server.t, running.app, who);
    expect(stamp.sequenceNo).toBe(2n);
    const chains = await server.t.sql<{ status: string; n: string; code: string }>(
      `SELECT c.status::text, c.head_sequence_no::text AS n, s.code FROM isca_chains c
         JOIN sync_nodes s ON s.id = c.node_id ORDER BY c.created_at`,
    );
    expect(chains).toEqual([
      { status: 'CLOSED', n: '2', code: 'CLOUD' },
      { status: 'ACTIVE', n: '2', code: 'S1' },
    ]);
  });

  it('sends its work to the cloud, which then holds the same rows', async () => {
    await addPartner(server.t, who, 'C002');
    await running.sync();
    expect(await contentOf(w.t, who)).toEqual(await contentOf(server.t, who));
    expect(await partners(w.t, who)).toEqual(['C001', 'C002']);
    const [open] = await server.t.sql<{ n: string }>(
      'SELECT count(*)::text AS n FROM replication_batches WHERE acknowledged_at IS NULL',
    );
    expect(open?.n).toBe('0');
  });

  it('refuses in the cloud what belongs to the server', async () => {
    await expect(addPartner(w.t, who, 'C999')).rejects.toThrow();
    await expect(record(w.t, w.cloudApp, who)).rejects.toMatchObject({ code: 'fiscal.wrong_node' });
    const answer = await w.vendorCall('GET', `/tenants/${who.tenantId}/servers`);
    expect(answer.body.items).toMatchObject([
      { code: 'S1', status: 'ACTIVE', report: { waitingChanges: expect.any(Number) as number } },
    ]);
  });

  it('works without internet, then catches up in order', async () => {
    w.internet.isUp = false;
    for (const code of ['C003', 'C004', 'C005']) {
      await addPartner(server.t, who, code);
      await record(server.t, running.app, who);
      await running.sync();
    }
    expect(await partners(w.t, who)).toEqual(['C001', 'C002']);
    w.internet.isUp = true;
    await running.sync();
    expect(await contentOf(w.t, who)).toEqual(await contentOf(server.t, who));
  });

  it('never applies half a batch', async () => {
    const before = await contentOf(w.t, who);
    // In one transaction, which is never split. Two could travel in two batches, and the cloud
    // would be right to keep the first.
    await server.t.db.withTenant(who, async (tx) => {
      await tx.partner.create({ data: partner(who, 'C006') });
      await tx.partner.create({ data: partner(who, 'C007') });
    });
    // Something in the cloud stands in the way of the second row.
    await w.t.sql(`ALTER TABLE partners ADD CONSTRAINT ck_test CHECK (code <> 'C007')`);
    try {
      await expect(running.sync()).rejects.toMatchObject({ code: 'node.batch_refused' });
      expect(await contentOf(w.t, who)).toEqual(before);
    } finally {
      await w.t.sql('ALTER TABLE partners DROP CONSTRAINT ck_test');
    }
    await running.sync();
    expect(await contentOf(w.t, who)).toEqual(await contentOf(server.t, who));
  });

  it('leaves its waiting work to the server', async () => {
    await server.t.sql(
      `INSERT INTO audit_exports (tenant_id, dossier_id, id, period_start, period_end, retain_until)
       VALUES ($1, $2, gen_random_uuid(), '2026-01-01', '2026-01-31', '2036-01-31')`,
      [who.tenantId, who.dossierId],
    );
    await running.sync();
    expect(await contentOf(w.t, who)).toEqual(await contentOf(server.t, who));
    expect(await server.t.db.tenantsWithQueuedPacks()).toEqual([who.tenantId]);
    expect(await w.t.db.tenantsWithQueuedPacks()).toEqual([]);
  });

  it('refuses a signed batch that changes what the vendor decides', async () => {
    const own = { tenant_id: who.tenantId, id: who.dossierId };
    const node = { tenant_id: who.tenantId, id: serverId, kind: 'LOCAL_SERVER' };
    const read = `SELECT (SELECT nif FROM dossiers WHERE id = $1) AS nif,
                         (SELECT count(*)::int FROM sync_nodes WHERE tenant_id = $2) AS nodes`;
    const before = await w.t.sql(read, [who.dossierId, who.tenantId]);
    const forged = [
      { t: 'dossiers', o: 'U', r: { ...own, nif: '001699999999999' } },
      { t: 'dossiers', o: 'D', r: own },
      { t: 'sync_nodes', o: 'U', r: { ...node, name: 'Serveur' } },
      { t: 'sync_nodes', o: 'U', r: { ...node, kind: 'VAN_DEVICE' } },
      {
        t: 'sync_nodes',
        o: 'I',
        r: { ...node, id: await newId(w.t), code: 'S9', name: 'Pirate', status: 'ACTIVE' },
      },
    ];
    for (const change of forged) {
      const payload = JSON.stringify([{ s: 1, ...change }]);
      await expect(
        w.t.db.withTenant(who, (tx) => applyChanges(tx, who.tenantId, payload)),
      ).rejects.toThrow('The control plane decides');
    }
    expect(await w.t.sql(read, [who.dossierId, who.tenantId])).toEqual(before);
  });

  it('receives the vendor’s changes at the next contact', async () => {
    await w.t.sql(`UPDATE dossiers SET legal_name = 'SPA Client' WHERE tenant_id = $1`, [
      who.tenantId,
    ]);
    await server.t.sql(`UPDATE dossiers SET phone = '0550 11 22 33'`);
    await running.sync();
    const read = 'SELECT legal_name, phone FROM dossiers WHERE tenant_id = $1';
    const wanted = [{ legal_name: 'SPA Client', phone: '0550 11 22 33' }];
    expect(await server.t.sql(read, [who.tenantId])).toEqual(wanted);
    expect(await w.t.sql(read, [who.tenantId])).toEqual(wanted);
  });

  it('prepares a company that the vendor adds, and gives it to this server', async () => {
    const change = { quotas: { max_dossiers: { limit: 2 } } };
    const rights = `/tenants/${who.tenantId}/entitlements`;
    const preview = await w.vendorCall('POST', `${rights}/preview`, change);
    const { previewToken } = preview.body;
    const reason = 'Deuxième société';
    await w.vendorCall('PUT', rights, { ...change, previewToken, reason });
    const answer = await w.vendorCall('POST', `/tenants/${who.tenantId}/dossiers`, {
      code: 'DEUX',
      legalName: 'EURL Deux',
      legalForm: 'EURL',
      rc: '16/00-7654321B27',
      nif: '001699999999999',
      nis: '001616010000002',
      ai: '16010000002',
      address: '2 rue Larbi Ben M’hidi, Alger',
      shareCapital: '100000',
      wilayaCode: '16',
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    await running.sync();
    await running.sync();
    const read = `
      SELECT w.code, n.kind::text FROM dossiers d
        JOIN warehouses w ON w.tenant_id = d.tenant_id AND w.dossier_id = d.id
        JOIN sync_nodes n ON n.tenant_id = d.tenant_id AND n.id = d.home_node_id
       WHERE d.tenant_id = $1 AND d.code = 'DEUX'`;
    const wanted = [{ code: 'DEPOT', kind: 'LOCAL_SERVER' }];
    expect(await server.t.sql(read, [who.tenantId])).toEqual(wanted);
    expect(await w.t.sql(read, [who.tenantId])).toEqual(wanted);
  });

  it('sends the content of files, checked against their hash', async () => {
    const files = running.app.files;
    const bytes = Buffer.from('%PDF-1.7 chèque');
    const staged = await files.stage({
      tenantId: who.tenantId,
      now: new Date(),
      name: 'chèque.pdf',
      mimeType: 'application/pdf',
      bytes,
    });
    await server.t.db.withTenant(who, (tx) => files.register(tx, staged, who.userId));
    await running.sync();
    await running.sync();
    expect(await w.cloudStore.get(staged.key)).toEqual(bytes);
  });

  it('receives the publisher’s signed commitment, row and document', async () => {
    const pdf = Buffer.from('%PDF-1.7 engagement signé');
    const issued = await w.vendorCall(
      'POST',
      `/tenants/${who.tenantId}/publisher-commitments?appVersion=1.0.0&issuedOn=2026-01-05`,
      pdf,
    );
    expect(issued.status).toBe(201);
    await running.sync();
    const [row] = await server.t.sql<{ key: string }>(
      'SELECT document_storage_key AS key FROM publisher_commitments',
    );
    expect(await server.store.get(row!.key)).toEqual(pdf);
    // A document that is here is not asked for again.
    w.internet.requests.length = 0;
    await running.sync();
    expect(w.internet.requests.filter(({ path }) => path.includes('/files/'))).toEqual([]);
  });

  it('survives the loss of an answer: the same batch is accepted twice', async () => {
    await addPartner(server.t, who, 'C008');
    await running.sync();
    await server.t.sql(
      `UPDATE replication_batches SET acknowledged_at = NULL WHERE node_seq = (SELECT max(node_seq) FROM replication_batches)`,
    );
    await running.sync();
    expect(await contentOf(w.t, who)).toEqual(await contentOf(server.t, who));
  });

  describe('and then loses the machine', () => {
    it('asks for a new activation when only the database comes back', async () => {
      // Work done without internet before the loss exists only in the backup.
      w.internet.isUp = false;
      await addPartner(server.t, who, 'C009');
      await record(server.t, running.app, who);
      await running.sync();
      w.internet.isUp = true;

      expect((await server.open()).state).toBe('READY');
      // The same content and the same position, in another database: a backup put back at once.
      const [here] = await server.t.sql<{ id: string }>(
        `SELECT oid::text AS id FROM pg_database WHERE datname = current_database()`,
      );
      const activatedWith = await server.folder.database();
      expect(activatedWith).toMatch(new RegExp(`^\\d+/${here!.id}$`));
      await server.folder.adoptNextKey(`${activatedWith!}0`);
      expect(await server.open()).toEqual({ state: 'RESTORED' });
      const { code } = await w.register(who.tenantId);
      expect(await server.activate({ code })).toBeNull();
    });

    it('sends what only the backup had, under a new series and chain', async () => {
      const old = running;
      running = await server.start();
      expect(running.identity.nodeId).not.toBe(serverId);
      await running.sync();
      expect(await contentOf(w.t, who)).toEqual(await contentOf(server.t, who));
      expect(await partners(w.t, who)).toContain('C009');
      const now = new Date();
      const ctx = dossierContext(who, now);
      const opened = await server.t.db.withTenant(ctx, async (tx) => {
        const scope = await running.app.auditIsca.begin(tx, ctx);
        return scope.nodeId;
      });
      expect(opened).toBe(running.identity.nodeId);
      // The old machine, if it ever comes back, is told to stop.
      await expect(old.sync()).rejects.toThrow();
    });

    it('refuses a backup that is older than the cloud’s copy', async () => {
      await addPartner(server.t, who, 'C010');
      await running.sync();
      await server.t.sql(
        `DELETE FROM replication_batches WHERE node_id = $1 AND node_seq = (SELECT last_seq FROM replication_tenants)`,
        [running.identity.nodeId],
      );
      await server.t.sql(
        `UPDATE replication_tenants SET last_seq = last_seq - 1, last_hash = (
           SELECT batch_hash FROM replication_batches b WHERE b.node_id = $1 ORDER BY node_seq DESC LIMIT 1)`,
        [running.identity.nodeId],
      );
      // The machine itself notices: its own folder remembers a later batch.
      expect(await server.open()).toEqual({ state: 'RESTORED' });
      const { code } = await w.register(who.tenantId);
      expect(await server.activate({ code })).toBe('node.backup_behind_cloud');

      // A code belongs to the machine that used it. Another one fills an empty server.
      const fresh = await w.machine();
      expect(await fresh.activate({ code })).toBe('node.code_invalid');
      const { code: other } = await w.register(who.tenantId);
      expect(await fresh.activate({ code: other })).toBeNull();
      const refilled = await fresh.start();
      await refilled.sync();
      expect(await partners(fresh.t, who)).toContain('C010');
      expect(await contentOf(w.t, who)).toEqual(await contentOf(fresh.t, who));
      const [file] = await fresh.t.sql<{ key: string }>(
        'SELECT storage_key AS key FROM stored_files',
      );
      expect((await fresh.store.get(file!.key))?.toString()).toContain('chèque');
    });
  });
});

describe('a server without internet', () => {
  it('is activated and updated with files on a USB key', async () => {
    const who = await w.customer();
    await addPartner(w.t, who, 'U001');
    const { code, serverId } = await w.register(who.tenantId);
    const server = await w.machine();
    const request = await server.requestFile(code);
    w.internet.isUp = false;
    const file = await w.vendorCall('POST', '/server-activations', request);
    expect(file.status).toBe(200);

    const damaged = Buffer.from(file.bytes);
    damaged[damaged.length >> 1]! ^= 1;
    expect(await server.activate({ file: damaged })).toBe('node.file_invalid');
    const stranger = await w.machine();
    expect(await stranger.activate({ file: file.bytes })).toBe('node.file_invalid');

    expect(await server.activate({ file: file.bytes })).toBeNull();
    const running = await server.start();
    expect(await partners(server.t, who)).toEqual(['U001']);

    await w.t.sql(`UPDATE dossiers SET legal_name = 'SNC Usb' WHERE tenant_id = $1`, [
      who.tenantId,
    ]);
    const update = await w.vendorCall(
      'GET',
      `/tenants/${who.tenantId}/servers/${serverId}/update-file`,
    );
    expect(update.status).toBe(200);
    const identity = {
      tenantId: who.tenantId,
      userId: who.userId,
      username: 'patron',
      sessionId: who.userId,
      locale: 'fr' as const,
      isTenantOwner: true,
      mustChangePassword: false,
      dossiers: new Map([[who.dossierId, new Set(['company.dossier.manage'] as const)]]),
      defaultDossierId: who.dossierId,
      impersonation: null,
    };
    const site = await running.serve({
      sessions: { readTenant: async () => identity, readPlatform: async () => null },
    });
    const answer = await site.inject({
      method: 'POST',
      url: '/api/v1/server-sync/update',
      payload: update.bytes,
      headers: { 'content-type': 'application/octet-stream' },
    });
    expect(answer.statusCode, answer.body).toBe(200);
    const [dossier] = await server.t.sql('SELECT legal_name FROM dossiers');
    expect(dossier).toEqual({ legal_name: 'SNC Usb' });
    const status = await site.inject({ method: 'GET', url: '/api/v1/server-sync' });
    expect(status.json()).toMatchObject({ sync: { side: 'SERVER', server: { code: 'S1' } } });
    await site.close();
    w.internet.isUp = true;
  }, 60_000);
});

describe('an activation code', () => {
  it('works for one machine only, and not at all once replaced', async () => {
    const who = await w.customer();
    const { code, serverId } = await w.register(who.tenantId);
    const renewed = await w.vendorCall(
      'POST',
      `/tenants/${who.tenantId}/servers/${serverId}/code`,
      {},
    );
    const [first, second] = [await w.machine(), await w.machine()];
    expect(await first.activate({ code })).toBe('node.code_invalid');
    const next = String(renewed.body.activation?.code);
    expect(await first.activate({ code: next })).toBeNull();
    expect(await second.activate({ code: next })).toBe('node.code_invalid');
  }, 60_000);
});

describe('sealing', () => {
  it('waits for a transaction that others may depend on, and keeps each one whole', async () => {
    const who = await w.customer();
    const { code } = await w.register(who.tenantId);
    const server = await w.machine();
    expect(await server.activate({ code })).toBeNull();
    const { tenantId } = who;
    const seal = async (max: number) => {
      const found = await server.t.db.withTenant(who, (tx) => sealChanges(tx, tenantId, max));
      const changes = JSON.parse(found?.payload ?? '[]') as { r: { code?: string } }[];
      return changes.map((change) => change.r.code);
    };
    /** Other test files run transactions on the same PostgreSQL, which hold ours back. */
    const sealed = (max: number) =>
      vi.waitUntil(async () => (await seal(max)).join(' '), { timeout: 20_000, interval: 50 });
    await sealed(1_000_000);

    const slow = new pg.Client({ connectionString: server.t.url('app') });
    await slow.connect();
    const add = `INSERT INTO partners (tenant_id, id, code, legal_name, is_customer) VALUES ($1, uuidv7(), $2, 'x', true)`;
    await slow.query('BEGIN');
    await slow.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    await slow.query(add, [tenantId, 'A1']);
    await addPartner(server.t, who, 'B1');
    expect(await seal(10)).toEqual([]);
    await slow.query(add, [tenantId, 'A2']);
    await slow.query(add, [tenantId, 'A3']);
    await slow.query('COMMIT');
    await slow.end();
    await addPartner(server.t, who, 'C1');

    // One change is wished for, but A is indivisible and B lies inside it.
    expect(await sealed(1)).toBe('A1 B1 A2 A3');
    expect(await sealed(1)).toBe('C1');
    expect(await seal(1)).toEqual([]);
  }, 60_000);
});
