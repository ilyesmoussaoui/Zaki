import {
  ERRORS,
  fileAnswer,
  HEADERS,
  restrict,
  type EntitlementSnapshot,
  type BodyOf,
  type Endpoint,
  type ErrorCode,
  type Problem,
  type ResponseOf,
} from '@zaki/contracts';
import type { z } from 'zod';

/** Thrown by a handler to answer with a problem, as the real API would. */
export class MockProblem extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly extra: Partial<Pick<Problem, 'params' | 'fields' | 'approvable'>> = {},
  ) {
    super(code);
  }
}

interface MockRequest<E extends Endpoint> {
  params: z.output<E['params']>;
  query: z.output<E['query']>;
  body: z.output<E['body']>;
  /** Exactly what was sent, before defaults. */
  rawBody: BodyOf<E>;
  /** The supervisor's token, when the call carries one. */
  approval: string | null;
}
export interface MockRoute {
  endpoint: Endpoint;
  pattern: RegExp;
  handle: (request: MockRequest<Endpoint>) => unknown;
}

/** Declares one route. Its shape is checked by the compiler and again on every call. */
export function route<E extends Endpoint>(
  endpoint: E,
  handle: (request: MockRequest<E>) => ResponseOf<E> | Promise<ResponseOf<E>>,
): MockRoute {
  return {
    endpoint,
    pattern: new RegExp(`^${endpoint.path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
    handle: handle as unknown as MockRoute['handle'],
  };
}

const json = (status: number, body: unknown, headers: HeadersInit = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const problemResponse = (code: ErrorCode, extra: MockProblem['extra'] = {}) =>
  json(ERRORS[code], { type: 'about:blank', status: ERRORS[code], code, ...extra });

/**
 * A `fetch` that answers from memory, for tests and for `pnpm dev:mock`. Requests and answers
 * are both parsed with the shared contract, so a screen that works here sends what the API
 * accepts, and the sample data has the shape the API returns.
 */
export function createMockFetch(
  routes: readonly MockRoute[],
  {
    headers,
    delayMs = 0,
    rights,
  }: {
    headers?: () => HeadersInit;
    delayMs?: number;
    /** Refuses and removes the fields of what the company did not buy, as the API does. */
    rights?: () => EntitlementSnapshot;
  } = {},
): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, 'http://mock.local');
    const method = init?.method ?? 'GET';
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    for (const { endpoint, pattern, handle } of routes) {
      const match = endpoint.method === method ? pattern.exec(url.pathname) : null;
      if (!match) continue;
      const sent = init?.body;
      const rawBody: unknown =
        typeof sent === 'string'
          ? JSON.parse(sent)
          : sent instanceof Blob
            ? new Uint8Array(await new Response(sent).arrayBuffer())
            : undefined;
      const query = Object.fromEntries(url.searchParams);
      const snapshot = rights?.();
      const bodySchema = snapshot ? restrict(endpoint.body, snapshot, 'input') : endpoint.body;
      const answerSchema = snapshot
        ? restrict(endpoint.response, snapshot, 'output')
        : endpoint.response;
      const parsed = {
        params: endpoint.params.safeParse(match.groups ? { ...match.groups } : undefined),
        query: endpoint.query.safeParse(
          url.searchParams.size || !endpoint.query.safeParse(undefined).success ? query : undefined,
        ),
        body: bodySchema.safeParse(rawBody),
      };
      if (!parsed.params.success) return problemResponse('resource.not_found');
      for (const part of [parsed.query, parsed.body]) {
        if (!part.success) {
          return problemResponse('request.invalid', {
            fields: part.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              code: issue.code,
            })),
          });
        }
      }
      try {
        const answer = await handle({
          params: parsed.params.data,
          query: parsed.query.data,
          body: parsed.body.data,
          rawBody,
          approval: new Headers(init?.headers).get(HEADERS.approval),
        } as MockRequest<Endpoint>);
        if (endpoint.download) {
          const file = fileAnswer.parse(answer);
          return new Response(new Uint8Array(file.bytes), {
            headers: {
              'content-type': file.mimeType,
              'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
              ...headers?.(),
            },
          });
        }
        return json(endpoint.status, answerSchema.parse(answer), headers?.());
      } catch (error) {
        if (error instanceof MockProblem) return problemResponse(error.code, error.extra);
        console.error(`Mock ${endpoint.id} broke the contract`, error);
        return problemResponse('server.unexpected');
      }
    }
    return problemResponse('resource.not_found');
  };
}
