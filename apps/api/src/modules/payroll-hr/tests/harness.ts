import {
  FLAG_KEYS,
  HEADERS,
  MODULE_KEYS,
  PERMISSIONS,
  QUOTA_KEYS,
  type Endpoint,
  type EntitlementSnapshot,
  type PermissionKey,
} from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { z } from 'zod';
import { createMemoryCache } from '../../../platform/cache/index.js';
import { buildServer } from '../../../platform/http/index.js';
import type { TenantIdentity } from '../../../platform/kernel/index.js';
import { createFiles, diskStore } from '../../../platform/storage/index.js';
import {
  createTenant,
  createTestDatabase,
  giveHomeNode,
  publishLegalRulesets,
  testAuditIsca,
  type TestTenant,
} from '../../../testing/index.js';
import { fiscalDz } from '../../fiscal-dz/index.js';
import { createPayrollHr, type CommissionDue } from '../index.js';

export interface Answer<T> {
  readonly status: number;
  readonly code: string | undefined;
  readonly fields: { path: string; code: string }[] | undefined;
  readonly body: T;
  readonly raw: string;
}
interface Input {
  readonly params?: Record<string, string>;
  readonly query?: Record<string, string>;
  readonly body?: unknown;
}
export type Caller = <E extends Endpoint>(
  endpoint: E,
  input?: Input,
  key?: string,
) => Promise<Answer<z.output<E['response']>>>;

const everything = <K extends string, V>(keys: readonly K[], value: V) =>
  Object.fromEntries(keys.map((k) => [k, value])) as Record<K, V>;

export type World = Awaited<ReturnType<typeof createWorld>>;

/** The real kernel, database, legal chain and storage. Only the sign-in is a stand-in. */
export async function createWorld(start = '2027-02-01T09:00:00Z') {
  let now = new Date(start);
  let isOn = true;
  const t = await createTestDatabase();
  await publishLegalRulesets(t);
  const directory = await mkdtemp(join(tmpdir(), 'zaki-payroll-'));
  const identities = new Map<string, TenantIdentity>();
  const storage = createFiles({
    db: t.db,
    store: diskStore(directory),
    takeSpace: async () => undefined,
  });
  const audit = testAuditIsca(t.db);
  /** Stands for the module that closes commission statements. */
  const commissions: { due: CommissionDue[]; paid: string[] } = { due: [], paid: [] };
  const app = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: ['loopback'],
      logLevel: 'silent',
      key: () => Buffer.alloc(32, 1),
    },
    db: t.db,
    cache: createMemoryCache(() => now.getTime()),
    sessions: {
      readTenant: async (cookies) => identities.get(cookies['__Host-zaki_session'] ?? '') ?? null,
      readPlatform: async () => null,
    },
    snapshots: {
      current: async (tenantId): Promise<EntitlementSnapshot> => ({
        tenantId,
        version: 1,
        revision: isOn ? 'on' : 'off',
        lifecycle: 'ACTIVE',
        preset: null,
        modules: { ...everything(MODULE_KEYS, true), payroll_hr: isOn },
        flags: everything(FLAG_KEYS, true),
        quotas: everything(QUOTA_KEYS, null),
        resolvedAt: now.toISOString(),
      }),
    },
    modules: [
      createPayrollHr({
        db: t.db,
        files: storage.files,
        audit: audit.calls,
        fiscal: fiscalDz,
        commissions: {
          due: async (_tx, _ctx, { month }) =>
            commissions.due.filter(
              (d) => d.month <= month && !commissions.paid.includes(d.statementId),
            ),
          markPaid: async (_tx, _v, { statementIds }) =>
            void commissions.paid.push(...statementIds),
        },
      }),
    ],
    clock: () => now,
  });

  /** Signs a user in with exactly these permissions, or with all of them. */
  const signIn = (tenant: TestTenant, permissions = Object.keys(PERMISSIONS)): Caller => {
    const session = randomUUID();
    identities.set(session, {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      username: 'test',
      sessionId: randomUUID(),
      locale: 'fr',
      isTenantOwner: false,
      mustChangePassword: false,
      dossiers: new Map([[tenant.dossierId, new Set(permissions as PermissionKey[])]]),
      defaultDossierId: tenant.dossierId,
      impersonation: null,
    });
    return async (e, input = {}, key = randomUUID()) => {
      const response = await app.inject({
        method: e.method,
        url: e.path.replace(/:(\w+)/g, (_, name: string) => input.params?.[name] ?? ''),
        ...(input.query ? { query: input.query } : {}),
        ...(input.body === undefined ? {} : { payload: input.body as object }),
        headers: {
          cookie: `__Host-zaki_session=${session}`,
          ...(e.idempotent ? { [HEADERS.idempotencyKey]: key } : {}),
        },
      });
      const isJson = String(response.headers['content-type']).includes('json');
      const body = isJson ? response.json() : null;
      const failed = response.statusCode >= 400;
      return {
        status: response.statusCode,
        code: failed ? body?.code : undefined,
        fields: failed ? body?.fields : undefined,
        body,
        raw: response.body,
      };
    };
  };

  return {
    t,
    commissions,
    signIn,
    company: async (): Promise<TestTenant> => {
      const tenant = await createTenant(t);
      await giveHomeNode(t, tenant);
      return tenant;
    },
    setNow: (instant: string) => void (now = new Date(instant)),
    setModule: (on: boolean) => void (isOn = on),
    async close() {
      await app.close();
      await t.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
