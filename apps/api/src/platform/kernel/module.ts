import type { Endpoint } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../database/index.js';
import type {
  DeviceContext,
  PlatformContext,
  PortalContext,
  PortalIdentity,
  PublicContext,
  RequestMeta,
  TenantContext,
} from './context.js';

type ContextOf<E extends Endpoint> = E['access'] extends { audience: 'tenant' }
  ? TenantContext
  : E['access'] extends { audience: 'platform' }
    ? PlatformContext
    : E['access'] extends { audience: 'device' }
      ? DeviceContext
      : E['access'] extends { audience: 'portal' }
        ? PortalContext
        : PublicContext;

export interface Input<E extends Endpoint> {
  readonly params: z.output<E['params']>;
  readonly query: z.output<E['query']>;
  readonly body: z.output<E['body']>;
}
export type Handler<E extends Endpoint> = (
  input: Input<E>,
  ctx: ContextOf<E>,
) => Promise<z.input<E['response']>>;

export type OnceHandler<E extends Endpoint> = (
  input: Input<E>,
  ctx: ContextOf<E>,
  tx: TenantTx,
) => Promise<z.input<E['response']>>;

export interface Route {
  readonly endpoint: Endpoint;
  /** `once` handlers receive the kernel's transaction. */
  readonly kind: 'plain' | 'once';
  readonly handler: (input: never, ctx: never, tx: never) => Promise<unknown>;
}

/**
 * Binds a handler to an endpoint from packages/contracts. Before the handler runs, the
 * kernel has checked session, entitlement, permission, read-only state and input.
 */
export function route<E extends Endpoint>(endpoint: E, handler: Handler<E>): Route {
  if (endpoint.idempotent) throw new Error(`${endpoint.id} is idempotent: bind it with routeOnce`);
  return { endpoint, kind: 'plain', handler: handler as Route['handler'] };
}

/**
 * For endpoints marked `idempotent`. The kernel opens the tenant transaction, and commits
 * the business change, the idempotency key and the stored answer together. A retry gets
 * the first answer. Do not open another transaction inside the handler.
 */
export function routeOnce<E extends Endpoint>(endpoint: E, handler: OnceHandler<E>): Route {
  const { audience } = endpoint.access;
  if (!endpoint.idempotent || (audience !== 'tenant' && audience !== 'portal')) {
    throw new Error(`${endpoint.id} is not idempotent, or has no tenant: bind it with route`);
  }
  return { endpoint, kind: 'once', handler: handler as Route['handler'] };
}

export interface DomainEvent {
  readonly id: string;
  /** `sales.document.validated.v1` */
  readonly type: string;
  readonly tenantId: string;
  readonly dossierId: string | null;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly payload: unknown;
}
export interface EventHandler {
  /** Unique name, for example `scf-accounting.post-sale`. */
  readonly name: string;
  readonly type: string;
  /** Runs in the transaction that marks the event as delivered, so its writes happen once. */
  readonly handle: (event: DomainEvent, tx: TenantTx) => Promise<void>;
}

export interface ScheduledJob {
  /** Unique name, for example `auth.delete-expired-sessions`. */
  readonly name: string;
  readonly everySeconds: number;
  /** Runs in the worker. Several workers may run it at once, so it must be safe to repeat. */
  readonly run: (now: Date) => Promise<void>;
}

/** A null answer means 401. */
export type PortalSessionReader = (
  cookies: Readonly<Record<string, string>>,
  meta: RequestMeta,
) => Promise<PortalIdentity | null>;

/** What a module's index.ts gives to the composition root in app.ts. */
export interface ApiModule {
  readonly name: string;
  readonly routes?: readonly Route[];
  readonly events?: readonly EventHandler[];
  readonly jobs?: readonly ScheduledJob[];
  /** Implemented by the order portal: who a request without a staff session comes from. */
  readonly portalSessions?: PortalSessionReader;
  /** Runs once in the server and in the worker, before they begin to work. */
  readonly start?: () => Promise<void>;
  readonly stop?: () => Promise<void>;
}
