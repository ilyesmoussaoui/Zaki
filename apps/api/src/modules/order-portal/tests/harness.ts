import { api, HEADERS, portal, type Endpoint } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { Cache } from '../../../platform/cache/index.js';
import type { ApiModule } from '../../../platform/kernel/index.js';
import { OutboxDispatcher } from '../../../platform/outbox/index.js';
import { memoryFiles } from '../../../testing/index.js';
import {
  createWorld,
  ok,
  type Answer,
  type CallInput,
  type Company,
} from '../../../testing/sales-world.js';
import { Argon2Hasher } from '../../auth-rbac/index.js';
import { createOrderDesk } from '../../sales-wholesale/index.js';
import { createOrderPortal } from '../index.js';

/** Fast, because these suites test the portal and not Argon2. */
const hasher = new Argon2Hasher({ memoryCost: 1024, timeCost: 2, parallelism: 1 });
const COOKIE = '__Host-zaki_portal';
export const PASSWORD = 'quatre camions rouges';

export type PortalWorld = Awaited<ReturnType<typeof createPortalWorld>>;

/** The sales world with the portal, and people who use it with real cookies. */
export async function createPortalWorld() {
  let cache: Cache | undefined;
  let module: ApiModule | undefined;
  const w = await createWorld((parts) => {
    cache = parts.cache;
    module = createOrderPortal({
      ...parts,
      files: memoryFiles(parts.db).files,
      hasher,
      desk: createOrderDesk(parts),
      invoiceCopy: async (_d, id, locale) => ({
        name: `${id}.pdf`,
        mimeType: 'application/pdf',
        bytes: new TextEncoder().encode(locale),
      }),
      publicUrl: 'https://zaki.test',
    });
    return [module];
  });
  if (!module || !cache) throw new Error('The world builds its modules');
  // Events are dated by the database, which knows nothing of the clock of these tests.
  const outbox = new OutboxDispatcher(w.db, [module], {
    info: () => undefined,
    error: () => undefined,
  });

  async function visit<E extends Endpoint>(
    e: E,
    input: CallInput & { readonly cookie?: string; readonly ip?: string } = {},
  ): Promise<Answer<z.output<E['response']>> & { cookie: string | undefined; bytes: string }> {
    const response = await w.server.inject({
      method: e.method,
      url: e.path.replace(/:(\w+)/g, (_, name: string) => input.params?.[name] ?? ''),
      ...(input.cookie ? { cookies: { [COOKIE]: input.cookie } } : {}),
      ...(input.query ? { query: input.query } : {}),
      ...(input.body === undefined ? {} : { payload: input.body as object }),
      ...(input.ip ? { remoteAddress: input.ip } : {}),
      headers: e.idempotent ? { [HEADERS.idempotencyKey]: input.key ?? randomUUID() } : {},
    });
    const isJson = String(response.headers['content-type'] ?? '').includes('json');
    const body = isJson ? response.json() : null;
    return {
      status: response.statusCode,
      problem: response.statusCode >= 400 ? body : {},
      body,
      bytes: response.body,
      cookie: response.cookies.find((c) => c.name === COOKIE)?.value,
    };
  }

  const tokenOf = (link: string) => link.split('#')[1] ?? '';

  /** Someone of this client who accepted an invitation and is signed in. */
  async function buyer(c: Company, clientId: string, more: Record<string, unknown> = {}) {
    const phone = `+2135${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const { person, link } = ok(
      await c.call(api.portalPeople.create, {
        body: {
          clientId,
          fullName: 'Karim Bensaïd',
          phone,
          email: null,
          seesAccount: true,
          ...more,
        },
      }),
    );
    const accepted = await visit(portal.portalSession.acceptInvitation, {
      body: { token: tokenOf(link), password: PASSWORD, locale: 'fr' },
    });
    ok(accepted);
    const { cookie } = accepted;
    if (!cookie) throw new Error('Accepting an invitation signs in');
    const call = <E extends Endpoint>(e: E, input: CallInput = {}) =>
      visit(e, { ...input, cookie });
    return { person, phone, link, cookie, call };
  }

  return { ...w, visit, buyer, tokenOf, outbox, cache };
}
