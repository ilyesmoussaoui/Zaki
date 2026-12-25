import type { Endpoint, PermissionKey } from '@zaki/contracts';
import type { z } from 'zod';
import type { ApiModule, TenantContext } from '../platform/kernel/index.js';
import type { TestDatabase } from './database.js';
import type { TestTenant } from './fixtures.js';
import { dossierContext } from './legal.js';

/** The context of a request by the owner of a tenant. */
export function tenantContext(tenant: TestTenant, now: Date): TenantContext {
  const base = dossierContext(tenant, now);
  return {
    ...base,
    ip: '127.0.0.1',
    userAgent: null,
    approvalToken: null,
    identity: {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      username: 'owner',
      sessionId: tenant.userId,
      locale: 'fr',
      isTenantOwner: true,
      mustChangePassword: false,
      dossiers: new Map([[tenant.dossierId, new Set<PermissionKey>()]]),
      defaultDossierId: tenant.dossierId,
      impersonation: null,
    },
    can: () => true,
    reply: { cookie: () => undefined, header: () => undefined },
  };
}

type Given<E extends Endpoint> = {
  [K in 'params' | 'query' | 'body']?: z.input<E[K]>;
};

/**
 * Calls an endpoint of a module without HTTP: same input and answer checks, same transaction
 * for `routeOnce`. Rights are the kernel's business and are not checked.
 */
export function caller(t: TestDatabase, module: ApiModule) {
  return async <E extends Endpoint>(
    endpoint: E,
    ctx: TenantContext,
    given: Given<E> = {},
  ): Promise<z.output<E['response']>> => {
    const found = module.routes?.find((r) => r.endpoint.id === endpoint.id);
    if (!found) throw new Error(`${module.name} does not serve ${endpoint.id}`);
    const input = {
      params: endpoint.params.parse(given.params),
      query: endpoint.query.parse(given.query),
      body: endpoint.body.parse(given.body),
    } as never;
    const answer =
      found.kind === 'once'
        ? await t.db.withTenant(ctx, (tx) => found.handler(input, ctx as never, tx as never))
        : await found.handler(input, ctx as never, undefined as never);
    return endpoint.response.parse(answer) as z.output<E['response']>;
  };
}
