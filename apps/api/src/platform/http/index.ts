import cookie from '@fastify/cookie';
import {
  FLAG_KEYS,
  HEADERS,
  isOpen,
  MODULE_KEYS,
  QUOTA_KEYS,
  restrict,
  type EntitlementSnapshot,
  type FileAnswer,
  type PermissionKey,
} from '@zaki/contracts';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { Cache } from '../cache/index.js';
import type { Config } from '../config/index.js';
import type { Database } from '../database/index.js';
import {
  AppError,
  fiscalDateOf,
  type ApiModule,
  type DeviceContext,
  type PlatformContext,
  type PortalContext,
  type PublicContext,
  type RequestMeta,
  type ResponseControls,
  type Route,
  type SessionReader,
  type SnapshotProvider,
  type TenantContext,
  type TenantIdentity,
} from '../kernel/index.js';
import { createDeviceReader } from '../sync/index.js';
import { sendFile } from './files.js';
import { parseBody, readBody, readBytes, readText } from './body.js';
import { authenticateDevice } from './device.js';
import { invalidInput, toAppError } from './errors.js';
import { KEY_FORMAT, requestHash, runOnce } from './idempotency.js';
import { openApiFor } from './openapi.js';

export interface ServerParts {
  readonly config: Pick<Config, 'publicUrl' | 'trustedProxies' | 'logLevel' | 'key'>;
  readonly db: Database;
  readonly cache: Cache;
  readonly sessions: SessionReader;
  readonly snapshots: SnapshotProvider;
  readonly modules: readonly ApiModule[];
  readonly clock?: () => Date;
  /** How long a stopping server waits for requests in progress. Default 10 seconds. */
  readonly drainMs?: number;
}

/** Channel whose messages are forwarded to every open screen of a tenant. */
export const signalChannel = (tenantId: string) => `signal:${tenantId}`;
/** Tells open screens to look again. The message says what changed, never the content. */
export const sendSignal = (
  cache: Cache,
  tenantId: string,
  type: 'entitlements' | 'portal-orders',
) => cache.publish(signalChannel(tenantId), type);

/** Everything of the order portal, whatever its routes say. */
const PORTAL = { module: 'b2b_order_portal' } as const;
const STREAM_LIFETIME_MS = 10 * 60 * 1000;

const everything = <K extends string, V>(keys: readonly K[], value: V) =>
  Object.fromEntries(keys.map((k) => [k, value])) as Record<K, V>;
/** Public and vendor routes have no tenant, so nothing is gated. Input is still strict. */
export const UNGATED: EntitlementSnapshot = {
  tenantId: '00000000-0000-0000-0000-000000000000',
  version: 1,
  revision: '',
  lifecycle: 'ACTIVE',
  preset: null,
  modules: everything(MODULE_KEYS, true),
  flags: everything(FLAG_KEYS, true),
  quotas: everything(QUOTA_KEYS, null),
  resolvedAt: '1970-01-01T00:00:00Z',
};

export async function buildServer(parts: ServerParts): Promise<FastifyInstance> {
  const { config, db, cache, sessions, snapshots } = parts;
  const clock = parts.clock ?? (() => new Date());
  const origin = new URL(config.publicUrl).origin;
  const idempotencyKey = config.key('idempotency');
  const devices = createDeviceReader(db);
  const portalSessions = parts.modules.find((m) => m.portalSessions)?.portalSessions;

  const app = Fastify({
    logger: {
      level: config.logLevel,
      // Bodies are never logged. Headers that carry a credential are masked.
      redact: ['req.headers.cookie', `req.headers["${HEADERS.approval}"]`],
    },
    genReqId: () => randomUUID(),
    trustProxy: config.trustedProxies,
    routerOptions: { ignoreTrailingSlash: false },
  });
  await app.register(cookie);
  app.removeAllContentTypeParsers();
  // Hands over the unread stream. See body.ts.
  app.addContentTypeParser('*', (_req, stream, done) => done(null, stream));

  const metaOf = (req: FastifyRequest): RequestMeta => {
    const now = clock();
    return {
      requestId: req.id,
      ip: req.ip,
      userAgent: req.headers['user-agent']?.slice(0, 400) ?? null,
      now,
      fiscalDate: fiscalDateOf(now),
    };
  };
  const controls = (reply: FastifyReply): ResponseControls => ({
    cookie(name, value, maxAge) {
      reply.setCookie(name, value ?? '', {
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'strict',
        ...(value === null ? { maxAge: 0 } : maxAge === undefined ? {} : { maxAge }),
      });
    },
    header: (name, value) => void reply.header(name, value),
  });
  const cookiesOf = (req: FastifyRequest) => req.cookies as Record<string, string>;

  /** SameSite cookies stop cross-site calls. This also covers sibling subdomains. */
  const checkOrigin = (req: FastifyRequest) => {
    if (req.method === 'GET') return;
    const from = req.headers.origin;
    if (from !== undefined && from !== origin) throw new AppError('auth.forbidden');
  };

  const checkLifecycle = (
    { lifecycle }: EntitlementSnapshot,
    allowedUntil: 'READ_ONLY' | 'ARCHIVED' | undefined,
    writes: boolean,
  ) => {
    const allowed =
      lifecycle === 'ACTIVE' ||
      allowedUntil === 'ARCHIVED' ||
      (lifecycle === 'READ_ONLY' && (!writes || allowedUntil === 'READ_ONLY'));
    if (!allowed) throw new AppError('tenant.read_only');
  };

  const openTenant = async (req: FastifyRequest, reply: FastifyReply, meta: RequestMeta) => {
    const identity = await sessions.readTenant(cookiesOf(req), meta);
    if (!identity) throw new AppError('auth.unauthenticated');
    const entitlements = await snapshots.current(identity.tenantId, meta.now);
    reply.header(HEADERS.entitlementsVersion, entitlements.revision);
    return { identity, entitlements };
  };

  /** A closed portal and a signed-out visitor look the same as for the staff: 404 and 401. */
  const openPortal = async (req: FastifyRequest, reply: FastifyReply, meta: RequestMeta) => {
    const identity = (await portalSessions?.(cookiesOf(req), meta)) ?? null;
    if (!identity) throw new AppError('auth.unauthenticated');
    const entitlements = await snapshots.current(identity.tenantId, meta.now);
    if (!isOpen(PORTAL, entitlements)) throw new AppError('resource.not_found');
    const ctx: PortalContext = {
      ...meta,
      tenantId: identity.tenantId,
      identity,
      entitlements,
      reply: controls(reply),
    };
    return ctx;
  };

  const tenantContext = (
    req: FastifyRequest,
    reply: FastifyReply,
    meta: RequestMeta,
    identity: TenantIdentity,
    entitlements: EntitlementSnapshot,
  ): TenantContext => {
    const asked = req.headers[HEADERS.dossier];
    if (asked !== undefined && (typeof asked !== 'string' || !identity.dossiers.has(asked))) {
      throw new AppError('resource.not_found');
    }
    const dossierId = asked ?? identity.defaultDossierId;
    const scopes = dossierId ? [identity.dossiers.get(dossierId)] : [...identity.dossiers.values()];
    const approval = req.headers[HEADERS.approval];
    return {
      ...meta,
      tenantId: identity.tenantId,
      identity,
      dossierId,
      entitlements,
      can: (permission: PermissionKey) => scopes.some((s) => s?.has(permission) ?? false),
      approvalToken: typeof approval === 'string' ? approval : null,
      reply: controls(reply),
    };
  };

  const parseInput = async (
    route: Route,
    req: FastifyRequest,
    snapshot: EntitlementSnapshot,
    read: () => unknown = () => {
      const { upload } = route.endpoint;
      return upload === undefined ? readBody(req) : readBytes(req, upload);
    },
  ) => {
    const source = { params: req.params, query: req.query, body: await read() };
    const result: Record<string, unknown> = {};
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = restrict(route.endpoint[part], snapshot, 'input');
      const raw = source[part];
      const empty =
        raw === undefined ||
        raw === null ||
        (part !== 'body' && Object.keys(raw as object).length === 0);
      const parsed = schema.safeParse(
        empty && route.endpoint[part].safeParse(undefined).success ? undefined : (raw ?? undefined),
      );
      if (!parsed.success) throw invalidInput(part, parsed.error);
      result[part] = parsed.data;
    }
    return result;
  };

  const send = async (
    route: Route,
    reply: FastifyReply,
    snapshot: EntitlementSnapshot,
    value: unknown,
  ) => {
    reply.header('cache-control', 'no-store').status(route.endpoint.status);
    if (route.endpoint.status === 204) return reply.send();
    if (route.endpoint.download) return sendFile(reply, value as FileAnswer);
    // A mismatch here is our bug, so it is not reported as invalid input.
    const body = restrict(route.endpoint.response, snapshot, 'output').parse(value);
    return reply.send(body);
  };

  /** Reads the input, runs the handler, and repeats the stored answer of an idempotent call. */
  const answer = async (
    route: Route,
    req: FastifyRequest,
    reply: FastifyReply,
    ctx: TenantContext | PortalContext,
    who: { userId: string | null; caller: string; dossierId?: string | null },
  ) => {
    const { entitlements } = ctx;
    const input = await parseInput(route, req, entitlements);

    if (route.kind === 'plain') {
      const value = await route.handler(input as never, ctx as never, undefined as never);
      return send(route, reply, entitlements, value);
    }
    const key = req.headers[HEADERS.idempotencyKey];
    if (typeof key !== 'string' || !KEY_FORMAT.test(key)) {
      throw new AppError('request.idempotency_key_required');
    }
    const hash = requestHash(idempotencyKey, [
      who.caller,
      who.dossierId ?? null,
      route.endpoint.id,
      input,
    ]);
    const { body } = await runOnce(
      db,
      ctx,
      { userId: who.userId, key, hash, status: route.endpoint.status },
      async (tx) => {
        const value = await route.handler(input as never, ctx as never, tx as never);
        // Checked before commit, so a malformed answer rolls the change back.
        return restrict(route.endpoint.response, entitlements, 'output').parse(value);
      },
    );
    return send(route, reply, entitlements, body);
  };

  const run = async (route: Route, req: FastifyRequest, reply: FastifyReply) => {
    const { access } = route.endpoint;
    const meta = metaOf(req);
    checkOrigin(req);

    if (access.audience === 'public') {
      const ctx: PublicContext = { ...meta, reply: controls(reply) };
      const input = await parseInput(route, req, UNGATED);
      const value = await route.handler(input as never, ctx as never, undefined as never);
      return send(route, reply, UNGATED, value);
    }

    if (access.audience === 'platform') {
      const identity = await sessions.readPlatform(cookiesOf(req), meta);
      if (!identity) throw new AppError('auth.unauthenticated');
      if (access.roles && !access.roles.includes(identity.role)) {
        throw new AppError('auth.forbidden');
      }
      const ctx: PlatformContext = { ...meta, identity, reply: controls(reply) };
      const input = await parseInput(route, req, UNGATED);
      const value = await route.handler(input as never, ctx as never, undefined as never);
      return send(route, reply, UNGATED, value);
    }

    if (access.audience === 'device') {
      const text = await readText(req, access.maxBodyBytes);
      const device = await authenticateDevice({ devices, cache }, req, text, meta.now);
      const entitlements = await snapshots.current(device.tenantId, meta.now);
      reply.header(HEADERS.entitlementsVersion, entitlements.revision);
      if (!access.kinds.includes(device.kind) || !isOpen(access.gate, entitlements)) {
        throw new AppError('resource.not_found');
      }
      if (device.isQuarantined && !access.allowQuarantined) {
        throw new AppError('device.quarantined');
      }
      checkLifecycle(entitlements, access.allowedUntil, req.method !== 'GET');
      const ctx: DeviceContext = {
        ...meta,
        tenantId: device.tenantId,
        device,
        entitlements,
        reply: controls(reply),
      };
      const input = await parseInput(route, req, entitlements, () => parseBody(req, text));
      const value = await route.handler(input as never, ctx as never, undefined as never);
      return send(route, reply, entitlements, value);
    }

    if (access.audience === 'portal') {
      const ctx = await openPortal(req, reply, meta);
      if (access.needs === 'account' && !ctx.identity.seesAccount) {
        throw new AppError('resource.not_found');
      }
      checkLifecycle(ctx.entitlements, access.allowedUntil, req.method !== 'GET');
      return answer(route, req, reply, ctx, { userId: null, caller: ctx.identity.portalUserId });
    }

    const { identity, entitlements } = await openTenant(req, reply, meta);
    // Before every other check, so a closed feature looks like an unknown address.
    if (!isOpen(access.gate, entitlements)) throw new AppError('resource.not_found');
    if (identity.mustChangePassword && !access.allowPasswordExpired) {
      throw new AppError('auth.password_change_required');
    }
    const writes = req.method !== 'GET';
    checkLifecycle(entitlements, access.allowedUntil, writes);
    if (identity.impersonation && writes && route.endpoint.id !== 'session.logout') {
      throw new AppError('tenant.read_only');
    }
    const ctx = tenantContext(req, reply, meta, identity, entitlements);
    if (access.permission && !ctx.can(access.permission)) throw new AppError('auth.forbidden');
    return answer(route, req, reply, ctx, {
      userId: identity.userId,
      caller: identity.userId,
      dossierId: ctx.dossierId,
    });
  };

  const routes = parts.modules.flatMap((m) => m.routes ?? []);
  for (const route of routes) {
    app.route({
      method: route.endpoint.method,
      url: route.endpoint.path,
      // A HEAD twin would answer for closed features as well, without adding anything.
      exposeHeadRoute: false,
      handler: (req, reply) => run(route, req, reply),
    });
  }

  app.get('/api/v1/openapi.json', async (req, reply) => {
    const { entitlements } = await openTenant(req, reply, metaOf(req));
    return openApiFor(
      routes.map((r) => r.endpoint),
      entitlements,
    );
  });

  /**
   * Open streams would otherwise hold up a restart. So would a connection that a browser
   * opened in advance and never used: Node does not count it as idle.
   */
  const streams = new Set<() => void>();
  app.addHook('preClose', async () => {
    streams.forEach((end) => end());
    setTimeout(() => app.server.closeAllConnections(), parts.drainMs ?? 10_000).unref();
  });

  /** Server-sent events. A stream ends after ten minutes, so the session is checked again. */
  app.get('/api/v1/signals', async (req, reply) => {
    const { identity, entitlements } = await openTenant(req, reply, metaOf(req));
    reply.hijack();
    const { raw } = reply;
    const write = (event: string, data: string) => raw.write(`event: ${event}\ndata: ${data}\n\n`);
    raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    const unsubscribe = await cache.subscribe(signalChannel(identity.tenantId), (type) =>
      write('signal', type),
    );
    write('hello', entitlements.revision);
    const beat = setInterval(() => raw.write(': \n\n'), 25_000);
    const close = () => void raw.end();
    streams.add(close);
    const end = setTimeout(close, STREAM_LIFETIME_MS);
    raw.on('close', () => {
      clearInterval(beat);
      clearTimeout(end);
      streams.delete(close);
      unsubscribe().catch((error: unknown) => req.log.warn(error));
    });
  });

  app.get('/health/live', { logLevel: 'warn' }, async () => ({ status: 'ok' }));
  app.get('/health/ready', { logLevel: 'warn' }, async () => {
    await Promise.all([db.ping(), cache.ping()]).catch((error: unknown) => {
      app.log.error(error);
      throw new AppError('server.unavailable');
    });
    return { status: 'ok' };
  });

  // An unknown address and a closed feature must be indistinguishable, signed in or not.
  app.setNotFoundHandler(async (req, reply) => {
    checkOrigin(req);
    if (req.url.startsWith('/api/v1/')) await openTenant(req, reply, metaOf(req));
    if (req.url.startsWith('/portal/v1/')) await openPortal(req, reply, metaOf(req));
    throw new AppError('resource.not_found');
  });
  app.setErrorHandler(async (error, req, reply) => {
    const known = toAppError(error);
    if (!known) req.log.error(error);
    const answer = known ?? new AppError('server.unexpected');
    return reply
      .status(answer.status)
      .header('cache-control', 'no-store')
      .type('application/problem+json')
      .send(answer.toProblem(req.id));
  });
  return app;
}
