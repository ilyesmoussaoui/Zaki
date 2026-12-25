import {
  FLAG_KEYS,
  HEADERS,
  MODULE_KEYS,
  PERMISSIONS,
  QUOTA_KEYS,
  api,
  endpoint,
  type Endpoint,
  type EntitlementSnapshot,
  type ErrorCode,
  type ModuleKey,
  type PermissionDefinition,
  type SystemRoleCode,
} from '@zaki/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createMemoryCache } from '../../../platform/cache/index.js';
import { buildServer } from '../../../platform/http/index.js';
import { AppError, route, type ApiModule } from '../../../platform/kernel/index.js';
import { createTestDatabase } from '../../../testing/index.js';
import { Argon2Hasher } from '../crypto/hasher.js';
import { createAuth, requirePermissionOrApproval, type ImpersonationPort } from '../index.js';

/** No permission of Phase 1 can be lent with a PIN, so the tests make one that can. */
const TEST_PERMISSIONS: Record<string, PermissionDefinition> = {
  ...PERMISSIONS,
  'company.dossier.manage': { ...PERMISSIONS['company.dossier.manage'], approvable: true },
};

export const sensitiveAction = endpoint({
  id: 'test.sensitiveAction',
  method: 'POST',
  path: '/api/v1/test/sensitive-action',
  access: { audience: 'tenant' },
  body: z.object({ subjectId: z.uuid(), exposure: z.string(), fail: z.boolean().optional() }),
  response: z.object({ approvedBy: z.string().nullable() }),
});

export interface Answer<T> {
  readonly status: number;
  readonly code: ErrorCode | undefined;
  readonly problem: { params?: Record<string, unknown>; fields?: unknown; approvable?: string };
  readonly body: T;
  readonly setCookie: string | undefined;
}
export interface CallOptions {
  readonly cookie?: string | undefined;
  readonly dossier?: string;
  readonly approval?: string;
  readonly ip?: string;
  readonly origin?: string;
  readonly key?: string;
}

export type World = Awaited<ReturnType<typeof createWorld>>;

/** The real kernel, module and database. Only the neighbours that other teams own are stand-ins. */
export async function createWorld() {
  let now = new Date('2027-01-04T08:00:00Z');
  const t = await createTestDatabase();
  const { db } = t;
  const cache = createMemoryCache(() => now.getTime());
  const modulesOff = new Map<string, Set<ModuleKey>>();
  const seats = new Map<string, number>();
  const support = new Map<string, NonNullable<Awaited<ReturnType<ImpersonationPort['resolve']>>>>();

  const snapshots = {
    current: async (tenantId: string): Promise<EntitlementSnapshot> => ({
      tenantId,
      version: 1,
      revision: '1',
      lifecycle: 'ACTIVE',
      preset: null,
      modules: Object.fromEntries(
        MODULE_KEYS.map((k) => [k, !modulesOff.get(tenantId)?.has(k)]),
      ) as EntitlementSnapshot['modules'],
      flags: Object.fromEntries(FLAG_KEYS.map((k) => [k, true])) as EntitlementSnapshot['flags'],
      quotas: Object.fromEntries(QUOTA_KEYS.map((k) => [k, null])) as EntitlementSnapshot['quotas'],
      resolvedAt: '2027-01-01T00:00:00Z',
    }),
  };
  const auth = createAuth({
    config: { role: 'cloud', key: (purpose) => Buffer.alloc(32, purpose) },
    db,
    cache,
    snapshots,
    permissions: TEST_PERMISSIONS,
    // Real Argon2, made cheap: these suites hash hundreds of passwords.
    hasher: new Argon2Hasher({ memoryCost: 1024, timeCost: 1, parallelism: 1 }),
    quota: {
      async take(_tx, { tenantId }) {
        const left = seats.get(tenantId) ?? 100;
        if (left === 0) throw new AppError('quota.exceeded');
        seats.set(tenantId, left - 1);
      },
      async release(_tx, { tenantId }) {
        seats.set(tenantId, (seats.get(tenantId) ?? 100) + 1);
      },
    },
    impersonation: {
      resolve: async (hash) => support.get(hash) ?? null,
      end: async (sessionId) => {
        for (const [hash, s] of support) if (s.sessionId === sessionId) support.delete(hash);
      },
    },
  });
  const testModule: ApiModule = {
    name: 'test',
    routes: [
      route(sensitiveAction, ({ body }, ctx) =>
        db.withTenant(ctx, async (tx) => {
          const approvedBy = await requirePermissionOrApproval(tx, ctx, {
            permission: 'company.dossier.manage',
            subjectType: 'sales_document',
            subjectId: body.subjectId,
            facts: { exposure: body.exposure },
          });
          if (body.fail) throw new AppError('resource.invalid_state');
          return { approvedBy };
        }),
      ),
    ],
  };
  const app = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: ['loopback'],
      logLevel: 'silent',
      key: () => Buffer.alloc(32, 1),
    },
    db,
    cache,
    sessions: auth.sessions,
    snapshots,
    modules: [auth.module, testModule],
    clock: () => now,
  });

  async function call<E extends Endpoint>(
    e: E,
    input: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown },
    options: CallOptions = {},
  ): Promise<Answer<z.output<E['response']>>> {
    const url = e.path.replace(/:(\w+)/g, (_, name: string) => input.params?.[name] ?? '');
    const response = await app.inject({
      method: e.method,
      url,
      ...(input.query ? { query: input.query } : {}),
      ...(input.body === undefined ? {} : { payload: input.body as object }),
      remoteAddress: options.ip ?? '41.96.10.20',
      headers: {
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...(options.dossier ? { [HEADERS.dossier]: options.dossier } : {}),
        ...(options.approval ? { [HEADERS.approval]: options.approval } : {}),
        ...(options.origin ? { origin: options.origin } : {}),
        ...(e.idempotent ? { [HEADERS.idempotencyKey]: options.key ?? randomUUID() } : {}),
      },
    });
    const body = response.body === '' ? null : response.json();
    const header = response.headers['set-cookie'];
    return {
      status: response.statusCode,
      code: response.statusCode >= 400 ? body.code : undefined,
      problem: response.statusCode >= 400 ? body : {},
      body,
      setCookie: Array.isArray(header) ? header[0] : header,
    };
  }

  const cookieOf = (answer: { setCookie: string | undefined }) => answer.setCookie?.split(';')[0];

  async function login(tenant: string, username: string, password: string, options?: CallOptions) {
    const answer = await call(
      api.session.login,
      { body: { tenant, username, password } },
      options ?? {},
    );
    return { ...answer, cookie: cookieOf(answer) };
  }

  /** A customer with two companies, whose owner has already chosen a password. */
  async function createTenant(status: 'ACTIVE' | 'PROSPECT' = 'ACTIVE') {
    const slug = `t-${randomBytes(6).toString('hex')}`;
    const tenantId = randomUUID();
    const [a, b] = [randomUUID(), randomUUID()];
    const created = await db.withPlatform(async (tx) => {
      await tx.tenant.create({ data: { id: tenantId, slug, displayName: 'Grossiste', status } });
      await db.setTenant(tx, tenantId);
      const wilaya = await tx.wilaya.findFirstOrThrow();
      for (const [index, id] of [a, b].entries()) {
        await tx.dossier.create({
          data: {
            id,
            tenantId,
            code: `D${index + 1}`,
            legalName: `Société ${index + 1}`,
            legalForm: 'SARL',
            rc: `16/00-${index}`,
            nif: `00001609900000${index}`,
            nis: '0',
            ai: '0',
            address: 'Alger',
            wilayaId: wilaya.id,
            isDefault: index === 0,
          },
        });
      }
      return auth.provisionTenant(tx, {
        tenantId,
        now,
        owner: { fullName: 'Le Patron', username: 'patron' },
      });
    });
    const roles = Object.fromEntries(
      (await db.withTenant({ tenantId }, (tx) => tx.role.findMany())).map((r) => [r.code, r.id]),
    ) as Record<SystemRoleCode, string>;
    const tenant = { tenantId, slug, a, b, roles, ownerId: created.userId };
    if (status === 'PROSPECT')
      return { ...tenant, owner: '', temporary: created.temporaryPassword };
    const owner = await activate(slug, 'patron', created.temporaryPassword);
    return { ...tenant, owner, temporary: created.temporaryPassword };
  }

  /** First login: chooses the usual test password and returns the session cookie. */
  async function activate(slug: string, username: string, temporary: string): Promise<string> {
    const { cookie } = await login(slug, username, temporary);
    if (!cookie) throw new Error(`Login failed for ${username}`);
    const changed = await call(
      api.session.changePassword,
      { body: { current: temporary, next: PASSWORD } },
      { cookie },
    );
    if (changed.status !== 204) throw new Error(`Password change failed: ${changed.code}`);
    return cookie;
  }

  type Tenant = Awaited<ReturnType<typeof createTenant>>;

  async function addUser(
    tenant: Tenant,
    username: string,
    roles: { roleId: string; dossierId: string | null }[],
  ) {
    const created = await call(
      api.users.create,
      { body: { username, fullName: 'Un Employé', temporaryPassword: TEMPORARY, roles } },
      { cookie: tenant.owner },
    );
    if (created.status !== 201) throw new Error(`User not created: ${created.code}`);
    return { ...created.body, cookie: await activate(tenant.slug, username, TEMPORARY) };
  }

  async function addRole(tenant: Tenant, code: string, permissions: string[]): Promise<string> {
    const created = await call(
      api.roles.create,
      { body: { code, nameFr: 'Rôle', nameAr: 'دور', permissions } },
      { cookie: tenant.owner },
    );
    if (created.status !== 201) throw new Error(`Role not created: ${created.code}`);
    return created.body.id;
  }

  return {
    app,
    auth,
    db,
    modulesOff,
    seats,
    support,
    call,
    cookieOf,
    login,
    createTenant,
    addUser,
    addRole,
    now: () => now,
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
    async close() {
      await app.close();
      await t.close();
    },
  };
}

export const PASSWORD = 'quatre camions blancs';
export const TEMPORARY = 'K7QM-2XHD-9RTA-W4PE';
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
