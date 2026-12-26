import { z } from 'zod';
import type { Gate } from './entitlements.js';
import type { PermissionKey } from './permissions.js';

export const platformRole = z.enum(['OWNER', 'ADMIN', 'SUPPORT', 'BILLING', 'READ_ONLY']);
export type PlatformRole = z.infer<typeof platformRole>;

/** Machines with their own key: a van's phone, or a customer's own server. */
export const deviceKind = z.enum(['VAN_DEVICE', 'LOCAL_SERVER']);
export type DeviceKind = z.infer<typeof deviceKind>;

/** Who may call. `public` routes run before a session exists. */
export type Access =
  | { readonly audience: 'public' }
  | {
      readonly audience: 'tenant';
      /** Omit only for routes every signed-in user needs, such as `/me`. */
      readonly permission?: PermissionKey;
      readonly gate?: Gate;
      /**
       * A READ_ONLY tenant may only read, and an ARCHIVED one may do nothing, unless the
       * route says otherwise. `READ_ONLY`: avoirs and closings. `ARCHIVED`: exports, logout.
       */
      readonly allowedUntil?: 'READ_ONLY' | 'ARCHIVED';
      /** Still allowed while the user must change their password. */
      readonly allowPasswordExpired?: true;
    }
  | {
      readonly audience: 'platform';
      /** Omit to allow every platform role. */
      readonly roles?: readonly PlatformRole[];
    }
  /** A request signed with a device's key: packages/sync-protocol, `request.ts`. No cookie. */
  | {
      readonly audience: 'device';
      readonly kinds: readonly [DeviceKind, ...DeviceKind[]];
      /**
       * Leave it out where a device hands over legal records: what was recorded while the
       * module was on is accepted after it is switched off.
       */
      readonly gate?: Gate;
      readonly allowedUntil?: 'READ_ONLY' | 'ARCHIVED';
      /** Still allowed after a broken record stopped the device's stream. */
      readonly allowQuarantined?: true;
      /** Largest body, in bytes. Default 2 MB. */
      readonly maxBodyBytes?: number;
    }
  /**
   * A customer's own client, signed in to the order portal. Always gated by `b2b_order_portal`.
   * It has no permissions: a handler sees one client file, and nothing else can be asked for.
   */
  | {
      readonly audience: 'portal';
      /** Balance, invoices and statement: only for people the wholesaler shows them to. */
      readonly needs?: 'account';
      readonly allowedUntil?: 'READ_ONLY' | 'ARCHIVED';
    };

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const none = z.undefined();
type None = typeof none;

export interface Endpoint<
  P extends z.ZodType = z.ZodType,
  Q extends z.ZodType = z.ZodType,
  B extends z.ZodType = z.ZodType,
  R extends z.ZodType = z.ZodType,
  A extends Access = Access,
> {
  readonly id: string;
  readonly method: Method;
  /** Full path, with `:name` parameters. */
  readonly path: string;
  /** Kept as its exact type: the server derives the handler's context from the audience. */
  readonly access: A;
  readonly params: P;
  readonly query: Q;
  readonly body: B;
  readonly response: R;
  readonly status: 200 | 201 | 202 | 204;
  /** The server stores the first answer and repeats it. Required for legal documents. */
  readonly idempotent: boolean;
  /** Largest file in bytes. The body is then the raw content of one file, not JSON. */
  readonly upload?: number;
  /** The response is a file: see `fileAnswer` in files.ts. */
  readonly download?: true;
}

/** One declaration, used by the server to register the route and by the client to call it. */
export function endpoint<
  R extends z.ZodType,
  const A extends Access,
  P extends z.ZodType = None,
  Q extends z.ZodType = None,
  B extends z.ZodType = None,
>(e: {
  id: string;
  method: Method;
  path: string;
  access: A;
  params?: P;
  query?: Q;
  body?: B;
  response: R;
  status?: 200 | 201 | 202 | 204;
  idempotent?: boolean;
  upload?: number;
  download?: true;
}): Endpoint<P, Q, B, R, A> {
  return {
    status: 200,
    idempotent: false,
    ...e,
    params: (e.params ?? none) as P,
    query: (e.query ?? none) as Q,
    body: (e.body ?? none) as B,
  };
}

export type ResponseOf<E extends Endpoint> = z.output<E['response']>;
export type BodyOf<E extends Endpoint> = z.input<E['body']>;
