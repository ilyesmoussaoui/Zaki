import {
  FLAG_KEYS,
  HEADERS,
  MODULE_KEYS,
  PERMISSIONS,
  QUOTA_KEYS,
  type Endpoint,
  type EntitlementSnapshot,
  type EventPayload,
  type EventType,
  type FlagKey,
  type PermissionKey,
} from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { createMemoryCache } from '../../../platform/cache/index.js';
import { buildServer } from '../../../platform/http/index.js';
import type { TenantIdentity } from '../../../platform/kernel/index.js';
import { OutboxDispatcher, publishDomainEvent } from '../../../platform/outbox/index.js';
import {
  createTenant,
  createTestDatabase,
  giveHomeNode,
  newId,
  testAuditIsca,
  type TestTenant,
} from '../../../testing/index.js';
import { createScfAccounting, type SubLedgers, type UninvoicedSale } from '../index.js';

export type World = Awaited<ReturnType<typeof createWorld>>;
interface Rights {
  module: boolean;
  flags: Partial<Record<FlagKey, boolean>>;
}

/** The real kernel, database, chain and module. Sessions and the other ledgers are stand-ins. */
export async function createWorld() {
  let now = new Date('2027-01-31T09:00:00Z');
  const t = await createTestDatabase();
  const { db } = t;
  const rights = new Map<string, Rights>();
  const identities = new Map<string, TenantIdentity>();
  const subLedgers: { -readonly [K in keyof SubLedgers]: SubLedgers[K] } = {};
  const uninvoiced: UninvoicedSale[] = [];
  const all = <K extends string, V>(keys: readonly K[], value: V) =>
    Object.fromEntries(keys.map((k) => [k, value])) as Record<K, V>;
  const snapshots = {
    async current(tenantId: string): Promise<EntitlementSnapshot> {
      const own = rights.get(tenantId) ?? { module: true, flags: {} };
      return {
        tenantId,
        version: 1,
        revision: '1',
        lifecycle: 'ACTIVE',
        preset: null,
        modules: { ...all(MODULE_KEYS, true), scf_accounting: own.module },
        flags: { ...all(FLAG_KEYS, true), ...own.flags },
        quotas: all(QUOTA_KEYS, null),
        resolvedAt: '2027-01-01T00:00:00Z',
      };
    },
  };
  const scf = createScfAccounting({
    db,
    snapshots,
    auditIsca: testAuditIsca(db).calls,
    partners: {
      async summaries(tx, ids) {
        const rows = await tx.partner.findMany({ where: { id: { in: [...ids] } } });
        return rows.map((p) => ({ id: p.id, code: p.code, name: p.legalName }));
      },
      async search(tx, text, limit) {
        const rows = await tx.partner.findMany({
          where: { legalName: { contains: text, mode: 'insensitive' } },
          take: limit,
        });
        return rows.map((p) => p.id);
      },
    },
    subLedgers,
    uninvoicedSales: async (_tx, _ctx, { from, to }) =>
      uninvoiced.filter((sale) => from <= sale.date && sale.date <= to),
    clock: () => now,
  });
  const app = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: ['loopback'],
      logLevel: 'silent',
      key: () => Buffer.alloc(32, 1),
    },
    db,
    cache: createMemoryCache(() => now.getTime()),
    sessions: {
      readTenant: async (cookies) => identities.get(cookies['__Host-zaki_session'] ?? '') ?? null,
      readPlatform: async () => null,
    },
    snapshots,
    modules: [scf],
    clock: () => now,
  });
  const problems: unknown[] = [];
  const dispatcher = new OutboxDispatcher(
    db,
    [scf],
    { info: () => undefined, error: (details) => void problems.push(details) },
    () => new Date(Date.now() + 60_000),
  );

  /** Signs a user in with these permissions in every company given. */
  function signIn(
    tenant: TestTenant,
    permissions: readonly PermissionKey[] = Object.keys(PERMISSIONS) as PermissionKey[],
    dossiers: readonly string[] = [tenant.dossierId],
  ): string {
    const cookie = randomUUID();
    identities.set(cookie, {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      username: 'comptable',
      sessionId: randomUUID(),
      locale: 'fr',
      isTenantOwner: false,
      mustChangePassword: false,
      dossiers: new Map(dossiers.map((id) => [id, new Set(permissions)])),
      defaultDossierId: tenant.dossierId,
      impersonation: null,
    });
    return cookie;
  }

  async function company(own: Partial<Rights> = {}) {
    const tenant = await createTenant(t);
    rights.set(tenant.tenantId, { module: true, flags: {}, ...own });
    await giveHomeNode(t, tenant);
    const partner = async (name: string) => {
      const id = await newId(t);
      await t.insert('partners', {
        tenant_id: tenant.tenantId,
        id,
        code: name.slice(0, 6).toUpperCase(),
        legal_name: name,
        is_customer: true,
        is_supplier: true,
      });
      return { partnerId: id, partnerName: name };
    };
    const treasury = async (kind: string, name: string) => {
      const id = await newId(t);
      await t.insert('treasury_accounts', {
        tenant_id: tenant.tenantId,
        dossier_id: tenant.dossierId,
        id,
        code: name.slice(0, 10).toUpperCase(),
        name,
        kind,
        currency_code: 'DZD',
      });
      return { id, kind, code: name, name };
    };
    const cookie = signIn(tenant);
    /** Calls the API as this company's accountant. Throws on an unexpected refusal. */
    async function ok<E extends Endpoint>(
      e: E,
      input: Parameters<typeof call>[1] = {},
    ): Promise<z.output<E['response']>> {
      const answer = await call(e, input, cookie);
      if (answer.status >= 400) throw new Error(`${e.id}: ${JSON.stringify(answer.body)}`);
      return answer.body as z.output<E['response']>;
    }
    return {
      ...tenant,
      cookie,
      partner,
      treasury,
      ok,
      refused: async (e: Endpoint, input: Parameters<typeof call>[1] = {}) => {
        const { body } = await call(e, input, cookie);
        return (body as { code?: string }).code;
      },
      /** What the other modules do when they validate something. */
      async publish<T extends EventType>(type: T, payload: EventPayload<T>): Promise<string> {
        const aggregateId = await newId(t);
        await db.withTenant(tenant, (tx) =>
          publishDomainEvent(tx, {
            tenantId: tenant.tenantId,
            dossierId: tenant.dossierId,
            type,
            aggregateType: 'Test',
            aggregateId,
            payload,
          }),
        );
        return aggregateId;
      },
    };
  }

  async function call(
    e: Endpoint,
    input: {
      params?: Record<string, string>;
      query?: Record<string, string>;
      body?: unknown;
      key?: string;
    },
    cookie: string,
  ) {
    const response = await app.inject({
      method: e.method,
      url: e.path.replace(/:(\w+)/g, (_, name: string) => input.params?.[name] ?? ''),
      ...(input.query ? { query: input.query } : {}),
      ...(input.body === undefined ? {} : { payload: input.body as object }),
      headers: {
        cookie: `__Host-zaki_session=${cookie}`,
        ...(e.idempotent ? { [HEADERS.idempotencyKey]: input.key ?? randomUUID() } : {}),
      },
    });
    return {
      status: response.statusCode,
      body: (response.body === '' ? null : response.json()) as unknown,
    };
  }

  return {
    t,
    db,
    rights,
    subLedgers,
    uninvoiced,
    problems,
    company,
    signIn,
    call,
    /** Delivers every waiting event, as the worker does. */
    deliver: () => dispatcher.drain(),
    setNow: (instant: string) => {
      now = new Date(instant);
    },
    async close() {
      await app.close();
      await t.close();
    },
  };
}
export type Company = Awaited<ReturnType<World['company']>>;

// Events with sensible defaults --------------------------------------------------------

export const sale = (
  partner: { partnerId: string; partnerName: string },
  more: Partial<EventPayload<'sales.document.validated.v1'>> = {},
): EventPayload<'sales.document.validated.v1'> => ({
  date: '2027-01-05',
  number: 'FAC-2027-000001',
  label: 'Facture',
  ...partner,
  documentType: 'FACTURE',
  avoirReason: null,
  dueDate: '2027-02-05',
  goodsHt: '10000.0000',
  servicesHt: '0.0000',
  tva: '1900.0000',
  packagingDeposit: '0.0000',
  ttc: '11900.0000',
  ...more,
});
export const cash = (
  account: EventPayload<'treasury.transaction.recorded.v1'>['account'],
  kind: string,
  direction: 'IN' | 'OUT',
  amount: string,
  more: Partial<EventPayload<'treasury.transaction.recorded.v1'>> = {},
): EventPayload<'treasury.transaction.recorded.v1'> => ({
  date: '2027-01-10',
  number: null,
  label: kind,
  kind,
  reversedKind: null,
  direction,
  mode: 'CASH',
  amount,
  stampDuty: '0.0000',
  stampCredit: '0.0000',
  account,
  partnerId: null,
  partnerName: null,
  instrumentId: null,
  expense: null,
  ...more,
});
export const stock = (
  operationType: string,
  value: string,
  more: Partial<EventPayload<'inventory.operation.validated.v1'>> = {},
): EventPayload<'inventory.operation.validated.v1'> => ({
  date: '2027-01-05',
  number: null,
  label: operationType,
  operationType,
  reversedType: null,
  value,
  soldValue: '0.0000',
  ...more,
});
export const purchase = (
  partner: { partnerId: string; partnerName: string },
  more: Partial<EventPayload<'purchasing.document.validated.v1'>> = {},
): EventPayload<'purchasing.document.validated.v1'> => ({
  date: '2027-01-03',
  number: 'ACH-1',
  label: 'Facture fournisseur',
  ...partner,
  documentType: 'FACTURE_FOURNISSEUR',
  supplierNumber: 'F-77',
  dueDate: null,
  goodsHt: '20000.0000',
  charges: [],
  tvaDeductible: '3800.0000',
  tvaNonDeductible: '0.0000',
  tvaCapitalGoods: '0.0000',
  stampDuty: '0.0000',
  packagingDeposit: '0.0000',
  ttc: '23800.0000',
  ...more,
});
