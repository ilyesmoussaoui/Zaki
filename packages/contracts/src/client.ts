import type { z } from 'zod';
import type { Endpoint, ResponseOf } from './endpoint.js';
import type { FileAnswer } from './files.js';
import { HEADERS, problem, type Problem } from './errors.js';

type Part<K extends string, S extends z.ZodType> =
  undefined extends z.input<S>
    ? [z.input<S>] extends [undefined]
      ? unknown
      : { [k in K]?: z.input<S> }
    : { [k in K]: z.input<S> };
export type CallInput<E extends Endpoint> = Part<'params', E['params']> &
  Part<'query', E['query']> &
  Part<'body', E['body']>;

export class ApiError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.code);
    this.name = 'ApiError';
  }
}

export interface ClientOptions {
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
  readonly dossierId?: () => string | undefined;
  /** Called on every response. Refetch the snapshot when it differs from yours. */
  readonly onEntitlementsRevision?: (revision: string) => void;
}
export interface CallOptions {
  /** Reuse the same key when retrying the same user action. */
  readonly idempotencyKey?: string;
  readonly approval?: string;
  readonly signal?: AbortSignal;
}

export type ApiClient = <E extends Endpoint>(
  endpoint: E,
  input: CallInput<E>,
  options?: CallOptions,
) => Promise<ResponseOf<E>>;

async function readFile(response: Response): Promise<FileAnswer> {
  const [, name] =
    /filename\*=UTF-8''([^;]+)/.exec(response.headers.get('content-disposition') ?? '') ?? [];
  return {
    name: name ? decodeURIComponent(name) : '',
    mimeType: response.headers.get('content-type') ?? 'application/octet-stream',
    bytes: new Uint8Array(await response.arrayBuffer()),
  };
}

/** Sessions are cookies, so nothing secret passes through here. */
export function createClient(config: ClientOptions = {}): ApiClient {
  return async (endpoint, input, options = {}) => {
    const { params, query, body } = input as {
      params?: Record<string, string>;
      query?: Record<string, unknown>;
      body?: unknown;
    };
    const path = endpoint.path.replace(/:(\w+)/g, (_, name: string) => {
      const value = params?.[name];
      if (value === undefined) throw new Error(`Missing path parameter ${name}`);
      return encodeURIComponent(value);
    });
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) search.set(key, String(value));
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    const isFile = endpoint.upload !== undefined;
    if (body !== undefined) {
      headers['content-type'] = isFile ? 'application/octet-stream' : 'application/json';
    }
    if (endpoint.idempotent) {
      headers[HEADERS.idempotencyKey] = options.idempotencyKey ?? crypto.randomUUID();
    }
    if (options.approval) headers[HEADERS.approval] = options.approval;
    const dossier = config.dossierId?.();
    if (dossier) headers[HEADERS.dossier] = dossier;

    const response = await (config.fetch ?? fetch)(
      `${config.baseUrl ?? ''}${path}${search.size ? `?${search}` : ''}`,
      {
        method: endpoint.method,
        headers,
        credentials: 'same-origin',
        ...(body === undefined
          ? {}
          : { body: isFile ? new Blob([body as Uint8Array<ArrayBuffer>]) : JSON.stringify(body) }),
        ...(options.signal ? { signal: options.signal } : {}),
      },
    );
    const seen = response.headers.get(HEADERS.entitlementsVersion);
    if (seen) config.onEntitlementsRevision?.(seen);
    if (response.status === 204) return null as never;
    if (response.ok && endpoint.download) return (await readFile(response)) as never;
    const payload: unknown = await response.json().catch(() => undefined);
    if (response.ok) return payload as never;
    const parsed = problem.safeParse(payload);
    throw new ApiError(
      parsed.success
        ? parsed.data
        : { type: 'about:blank', status: response.status, code: 'server.unavailable' },
    );
  };
}
