import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  company,
  customer,
  keyPair,
  startSuperAdmin,
  type Caller,
  type Harness,
  type Json,
} from './testing/harness.js';

let h: Harness;
let admin: Caller;
let agent: Caller;
let tenant: Json;
beforeAll(async () => {
  h = await startSuperAdmin();
  [admin, agent] = [await h.signIn('ADMIN'), await h.signIn('SUPPORT', 'Lina Support')];
  tenant = (await admin('POST', '/tenants', customer('client'))).body.tenant;
});
afterAll(() => h.close());

const reason = 'Ticket 812, facture introuvable';
const enter = (who: Caller, id = tenant.id) =>
  who('POST', `/tenants/${id}/impersonations`, { reason });
const hashIn = (setCookie: string) => {
  const token = /__Host-zaki_session=([^;,]+)/.exec(setCookie)?.[1] ?? '';
  return createHash('sha256').update(decodeURIComponent(token)).digest('hex');
};

describe('support access', () => {
  it('needs a written reason', async () => {
    const short = await agent('POST', `/tenants/${tenant.id}/impersonations`, { reason: 'aide' });
    expect(short.status).toBe(400);
    const reader = await h.signIn('READ_ONLY');
    expect((await enter(reader)).status).toBe(403);
  });

  it('opens a 30-minute session that both sides can read about', async () => {
    const { status, body, setCookie } = await enter(agent);
    expect(status).toBe(201);
    expect(body).toMatchObject({
      expiresAt: '2026-06-15T09:30:00.000Z',
      redirectTo: 'https://app.zaki.test',
    });
    expect(setCookie).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    expect(JSON.stringify(body)).not.toContain('zi1_');

    const session = await h.impersonation.resolve(hashIn(setCookie), h.clock.now);
    expect(session).toMatchObject({
      sessionId: body.id,
      tenantId: tenant.id,
      agent: 'Lina Support',
      reason,
    });

    // The customer sees it in their own journal, through their own role.
    const seen = await h.t.db.withTenant({ tenantId: tenant.id }, (tx) =>
      tx.auditLog.findMany({ where: { entityId: body.id } }),
    );
    expect(seen).toEqual([
      expect.objectContaining({
        action: 'super-admin.support_access.started',
        reason,
        after: { agent: 'Lina Support' },
      }),
    ]);
    const ours = await admin('GET', '/audit-log?action=super-admin.impersonation');
    expect(ours.body.items[0]).toMatchObject({
      actor: 'Lina Support',
      reason,
      tenantName: 'Client client',
    });
  });

  it('shows the customer account, and changes nothing in it', async () => {
    const { setCookie } = await enter(agent);
    const [cookie = ''] = setCookie.split(';');
    const visit = (method: 'GET' | 'PATCH' | 'POST', url: string, payload?: object) =>
      h.server.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    const me = await visit('GET', '/api/v1/me');
    expect(me.statusCode).toBe(200);
    expect(me.body).toContain('Lina Support');
    const write = await visit('PATCH', '/api/v1/me/preferences', { locale: 'ar' });
    expect([write.statusCode, write.json().code]).toEqual([403, 'tenant.read_only']);
    expect((await visit('POST', '/api/v1/auth/logout')).statusCode).toBe(204);
    expect((await visit('GET', '/api/v1/me')).statusCode).toBe(401);
  });

  it('ends the earlier session when another one starts', async () => {
    const first = await enter(agent);
    const second = await enter(agent);
    const at = h.clock.now;
    expect(await h.impersonation.resolve(hashIn(first.setCookie), at)).toBeNull();
    expect(await h.impersonation.resolve(hashIn(second.setCookie), at)).not.toBeNull();
  });

  it('stops at its end, at the exit button, and when the agent is dismissed', async () => {
    const { resolve } = h.impersonation;
    const timed = await enter(agent);
    expect(await resolve(hashIn(timed.setCookie), new Date('2026-06-15T09:30:00Z'))).toBeNull();

    const other = await h.signIn('SUPPORT');
    const mine = await enter(agent);
    expect((await other('POST', `/impersonations/${mine.body.id}/end`)).status).toBe(404);
    const ended = await agent('POST', `/impersonations/${mine.body.id}/end`);
    expect(ended.status).toBeLessThan(300);
    expect(ended.setCookie).toContain('Max-Age=0');
    expect(await resolve(hashIn(mine.setCookie), h.clock.now)).toBeNull();

    const left = await enter(agent);
    await h.impersonation.end(left.body.id, h.clock.now);
    expect(await resolve(hashIn(left.setCookie), h.clock.now)).toBeNull();

    const dismissed = await enter(other);
    await h.t.sql('UPDATE platform_users SET is_active = false WHERE id = $1', [other.id]);
    expect(await resolve(hashIn(dismissed.setCookie), h.clock.now)).toBeNull();
  });

  it('has nothing to open for a prospect', async () => {
    const prospect = await admin('POST', '/tenants', {
      slug: 'prospect',
      displayName: 'Futur client',
      preset: 'GROSSISTE_PRO',
      start: { kind: 'PROSPECT' },
    });
    expect((await enter(agent, prospect.body.tenant.id)).body.code).toBe('resource.invalid_state');
  });
});

describe('licences', () => {
  it('are issued to a local server and replaced by a read-only one when revoked', async () => {
    const body = customer('on-site', { deploymentMode: 'HYBRID_LOCAL' });
    const { id } = (await admin('POST', '/tenants', body)).body.tenant;
    expect((await admin('GET', `/tenants/${id}`)).body.nodes).toEqual([]);
    const { publicKeyPem } = keyPair();
    const node = await h.t.insert('sync_nodes', {
      tenant_id: id,
      id: (await h.t.sql<Json>('SELECT uuidv7() AS id'))[0].id,
      code: 'SRV',
      name: 'Serveur Alger',
      kind: 'LOCAL_SERVER',
      status: 'ACTIVE',
      public_key: publicKeyPem,
    });
    const issue = (nodeId: unknown) =>
      admin('POST', `/tenants/${id}/licenses`, { nodeId, validDays: 365 });
    const issued = await issue(node.id);
    expect(issued.status).toBe(201);
    expect(issued.body).toMatchObject({ lifecycle: 'ACTIVE', snapshotVersion: 1, revokedAt: null });
    expect(issued.body.token.split('.')).toHaveLength(3);
    expect((await agent('POST', `/licenses/${issued.body.id}/revoke`, { reason })).status).toBe(
      403,
    );

    const revoked = await admin('POST', `/licenses/${issued.body.id}/revoke`, { reason });
    expect(revoked.body.revokedAt).not.toBeNull();
    const { items } = (await agent('GET', `/tenants/${id}/licenses`)).body;
    expect(items.map((l: Json) => [l.lifecycle, l.revokedAt !== null])).toEqual([
      ['READ_ONLY', false],
      ['ACTIVE', true],
    ]);
    expect(JSON.stringify(items)).not.toContain(issued.body.token);
    // The cloud's own node signs documents; it needs no licence.
    expect((await issue(tenant.nodes[0].id)).status).toBe(404);
  });
});

describe('the journal', () => {
  it('pages, filters by customer, and cannot be rewritten', async () => {
    const other = (await admin('POST', '/tenants', customer('other', { dossier: company() }))).body
      .tenant;
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const next: string = cursor ? `&cursor=${cursor}` : '';
      const { body } = await admin('GET', `/audit-log?tenantId=${tenant.id}&limit=2${next}`);
      expect(body.items.every((e: Json) => e.tenantId === tenant.id)).toBe(true);
      seen.push(...body.items.map((e: Json) => e.id));
      cursor = body.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThan(5);
    expect(other.id).not.toBe(tenant.id);
    await expect(
      h.t.db.withPlatform((tx) => tx.platformAuditLog.updateMany({ data: { reason: 'x' } })),
    ).rejects.toThrow();
    await expect(h.t.db.withPlatform((tx) => tx.platformAuditLog.deleteMany())).rejects.toThrow();
  });

  it('registers a signed integrity commitment once per version', async () => {
    const path = `/tenants/${tenant.id}/publisher-commitments`;
    const pdf = Buffer.from('%PDF-1.7 signed');
    const issue = (issuedOn = '2026-06-15', body = pdf) =>
      admin('POST', `${path}?appVersion=1.0.0&issuedOn=${issuedOn}`, body);
    expect((await issue()).status).toBe(403);
    admin = await h.signIn('OWNER');
    expect((await issue('2026-06-16')).body.code).toBe('request.invalid');
    expect((await issue('2026-06-15', Buffer.from('not a PDF'))).body.code).toBe('request.invalid');
    const { status, body } = await issue();
    expect(status).toBe(201);
    expect((await issue()).body.code).toBe('resource.already_exists');

    const list = await agent('GET', path);
    expect(list.body).toEqual({
      currentVersion: '1.0.0',
      items: [
        {
          id: body.id,
          appVersion: '1.0.0',
          issuedOn: '2026-06-15',
          issuedBy: 'OWNER',
          sha256: createHash('sha256').update(pdf).digest('hex'),
        },
      ],
    });
    const other = (await admin('POST', '/tenants', customer('neighbour'))).body.tenant;
    expect((await admin('GET', `/tenants/${other.id}/publisher-commitments`)).body.items).toEqual(
      [],
    );
    const elsewhere = `/tenants/${other.id}/publisher-commitments/${body.id}/document`;
    expect((await admin('GET', elsewhere)).status).toBe(404);
  });
});
