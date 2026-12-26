import { api, type PermissionKey } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OutboxDispatcher } from '../../../../platform/outbox/index.js';
import { createWorld as salesWorld, ok, type Company } from '../../../../testing/sales-world.js';
import { createOwnerBoard, type OwnerDeps } from '../index.js';

export { ok, type Company };

export interface Received {
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly raw: string;
  readonly body: Record<string, unknown>;
}
interface Answer {
  readonly status: number;
  readonly body?: unknown;
}

/** Telegram, WhatsApp or a customer's own program, on this machine. Nothing real is called. */
export async function standIn(answer: (request: Received) => Answer) {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const seen = {
        path: request.url ?? '',
        headers: request.headers,
        raw,
        body: JSON.parse(raw || '{}') as Record<string, unknown>,
      };
      received.push(seen);
      const { status, body } = answer(seen);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body ?? {}));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () => new Promise<void>((done) => void server.close(() => done())),
  };
}
export type StandIn = Awaited<ReturnType<typeof standIn>>;

export async function createWorld() {
  const state = {
    /** What the bot has not confirmed yet. */
    updates: [] as { update_id: number; message: object }[],
    telegram: { status: 200 } as Answer,
    whatsapp: { status: 200 } as Answer,
    webhook: { status: 200 } as Answer,
  };
  const telegram = await standIn(({ path, body }) => {
    if (path.endsWith('/getMe'))
      return { status: 200, body: { ok: true, result: { username: 'ZakiTestBot' } } };
    if (path.endsWith('/getUpdates')) {
      const offset = Number(body.offset ?? 0);
      state.updates = state.updates.filter((u) => u.update_id >= offset);
      return { status: 200, body: { ok: true, result: state.updates } };
    }
    const { status, body: said } = state.telegram;
    return { status, body: said ?? { ok: status === 200, result: {} } };
  });
  const whatsapp = await standIn(() => state.whatsapp);
  const webhook = await standIn(() => state.webhook);
  const services = [telegram, whatsapp, webhook];

  const messaging: OwnerDeps['messaging'] = {
    telegram: { token: 'TEST-TOKEN', url: telegram.url },
    whatsapp: { token: 'TEST-TOKEN', phoneNumberId: '1000', url: whatsapp.url },
    privateAddresses: true,
  };
  const errors: unknown[] = [];
  const log = { info: () => undefined, error: (details: object) => void errors.push(details) };
  const w = await salesWorld((shared) => [
    createOwnerBoard({ ...shared, messaging, signingKey: Buffer.alloc(32, 7), log }),
  ]);
  const jobs = new Map(w.modules.flatMap((m) => m.jobs ?? []).map((job) => [job.name, job]));
  const job = (name: string) => jobs.get(`reports-exports.${name}`)?.run(w.clock.now);
  // Events are stamped by PostgreSQL, whose clock is the real one.
  const outbox = new OutboxDispatcher(w.db, w.modules, log, () => new Date(Date.now() + 60_000));

  /**
   * Replaces the roles of someone in the database, where the worker reads them. The shared world
   * keeps the rights of a request in memory only. Without a company, the role is held everywhere.
   */
  async function setRole(
    c: Company,
    userId: string,
    rights: 'OWNER' | readonly PermissionKey[],
    dossierId: string | null = null,
  ) {
    const tenant_id = c.tenantId;
    await w.t.sql('DELETE FROM user_roles WHERE tenant_id = $1 AND user_id = $2', [
      tenant_id,
      userId,
    ]);
    const isOwner = rights === 'OWNER';
    const role_id = randomUUID();
    const code = isOwner ? 'OWNER' : role_id;
    await w.t.insert('roles', {
      ...{ id: role_id, tenant_id, code, is_system: isOwner },
      ...{ name_fr: code, name_ar: code },
    });
    for (const permission_key of isOwner ? [] : rights) {
      await w.t.insert('role_permissions', {
        ...{ id: randomUUID(), tenant_id, role_id, permission_key },
      });
    }
    await w.t.insert('user_roles', {
      ...{ id: randomUUID(), tenant_id, role_id, user_id: userId, scope_dossier_id: dossierId },
    });
  }

  return {
    ...w,
    setRole,
    async company(...args: Parameters<typeof w.company>) {
      const c = await w.company(...args);
      await setRole(c, c.userId, 'OWNER');
      return c;
    },
    state,
    telegram,
    whatsapp,
    webhook,
    errors,
    /** Lets every handler see what happened. */
    async settle() {
      await outbox.drain();
      if (errors.length > 0) throw new Error('A handler failed', { cause: errors[0] });
    },
    deliver: () => job('deliver-alerts'),
    watch: () => job('watch-companies'),
    linkTelegram: () => job('link-telegram'),
    at: (instant: string) => void (w.clock.now = new Date(instant)),
    async close() {
      await w.close();
      await Promise.all(services.map((service) => service.close()));
    },
  };
}
export type World = Awaited<ReturnType<typeof createWorld>>;

export const cashbox = async (c: Company, code = 'CAISSE') =>
  ok(
    await c.call(api.treasuryAccounts.create, {
      body: { code, name: `Caisse ${code}`, kind: 'CASHBOX' },
    }),
  ).id;

/** Sells and is paid in cash. The TTC of a piece at 100 is 119. */
export async function sell(
  c: Company,
  type: 'BL' | 'FACTURE',
  line: Record<string, unknown>,
  more: { cashboxId?: string; clientId?: string } = {},
) {
  const clientId = more.clientId ?? (await c.client()).id;
  const draft = await c.draft(type, clientId, [line]);
  const parts = [{ mode: 'CASH', accountId: more.cashboxId, amount: draft.totals.ttc }];
  const body = more.cashboxId ? { payment: { parts } } : {};
  return ok(await c.validate(draft, { body })).document;
}

export const alertsOf = async (
  c: Company,
): Promise<({ code: string } & Record<string, unknown>)[]> =>
  ok(await c.call(api.ownerAlerts.list)).items.map(({ code, data }) => ({ code, ...data }));

export async function closeCashbox(c: Company, accountId: string, missing = 0) {
  const seen = ok(await c.call(api.dailyClosings.preview, { query: { accountId } }));
  const total = Math.trunc(Number(seen.expected)) - missing;
  return ok(
    await c.call(api.dailyClosings.close, {
      body: {
        accountId,
        businessDate: seen.businessDate,
        expected: seen.expected,
        counts: { 1: total },
        ...(missing ? { differenceReason: 'Rendu de monnaie' } : {}),
      },
    }),
  );
}
