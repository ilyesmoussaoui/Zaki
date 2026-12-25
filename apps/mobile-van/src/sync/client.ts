import {
  problem,
  vanSync,
  type BodyOf,
  type Endpoint,
  type Problem,
  type ResponseOf,
} from '@zaki/contracts';
import { signRequest, toBase64Url, type NodeIdentity, type Signer } from '@zaki/sync-protocol';
import type { z } from 'zod';

export type Answer<E extends Endpoint> =
  | { readonly ok: true; readonly value: ResponseOf<E> }
  /** `null`: nothing answered. */
  | { readonly ok: false; readonly problem: Problem | null };

const TIMEOUT_MS = 30_000;

async function send<E extends Endpoint>(
  endpoint: E,
  body: string,
  headers: Record<string, string>,
): Promise<Answer<E>> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(endpoint.path, {
      method: endpoint.method,
      headers: { accept: 'application/json', 'content-type': 'application/json', ...headers },
      body,
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    payload = await response.json();
  } catch {
    return { ok: false, problem: null };
  }
  if (response.ok) {
    // A captive Wi-Fi portal answers 200 with its own page.
    const parsed = (endpoint.response as z.ZodType<ResponseOf<E>>).safeParse(payload);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, problem: null };
  }
  const parsed = problem.safeParse(payload);
  return { ok: false, problem: parsed.success ? parsed.data : null };
}

export const enrol = (body: BodyOf<typeof vanSync.enrol>): Promise<Answer<typeof vanSync.enrol>> =>
  send(vanSync.enrol, JSON.stringify(body), {});

export interface SignedClientOptions {
  readonly who: NodeIdentity;
  readonly signer: Signer;
  readonly now: () => number;
  /** Told the server's time, so the phone's own clock can be wrong without harm. */
  readonly onServerTime: (serverTime: string) => void;
}

/** Calls the office as this device: each request carries its own signature. */
export function createSignedClient({ who, signer, now, onServerTime }: SignedClientOptions) {
  return async function call<E extends Endpoint>(
    endpoint: E,
    input: BodyOf<E>,
  ): Promise<Answer<E>> {
    const body = JSON.stringify(input);
    const attempt = async () => {
      const headers = await signRequest(
        {
          ...who,
          method: endpoint.method,
          path: endpoint.path,
          body,
          time: new Date(now()).toISOString(),
          nonce: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
        },
        signer,
      );
      return send(endpoint, body, headers);
    };
    const first = await attempt();
    const serverTime = !first.ok && first.problem?.params?.['serverTime'];
    if (first.ok || first.problem?.code !== 'device.clock_skew' || typeof serverTime !== 'string') {
      return first;
    }
    onServerTime(serverTime);
    return attempt();
  };
}
export type SignedClient = ReturnType<typeof createSignedClient>;
