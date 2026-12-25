import {
  problem,
  type BodyOf,
  type Endpoint,
  type ErrorCode,
  type ResponseOf,
} from '@zaki/contracts';
import { signRequest } from '@zaki/sync-protocol';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../platform/kernel/index.js';
import { signText } from './node-folder.js';
import type { ServerIdentity } from './ports.js';

export interface CloudLink {
  /** Throws `node.cloud_unreachable`, or the error that the cloud answered. */
  call<E extends Endpoint>(
    endpoint: E,
    input: {
      readonly body?: BodyOf<E>;
      readonly id?: string;
      readonly query?: Record<string, string>;
    },
    now: Date,
  ): Promise<ResponseOf<E>>;
}

/** Calls the cloud as this server. Without an identity, only public endpoints answer. */
export function cloudLink(options: {
  readonly cloudUrl: string | null;
  readonly identity?: ServerIdentity;
  readonly fetch?: typeof fetch;
}): CloudLink {
  const { cloudUrl, identity } = options;
  const send = options.fetch ?? fetch;
  const unreachable = () => new AppError('node.cloud_unreachable');
  /** Added to this machine's clock, so that a wrong clock does not stop the synchronisation. */
  let skewMs = 0;

  return {
    async call(endpoint, input, now) {
      if (!cloudUrl) throw unreachable();
      const search = new URLSearchParams(input.query).toString();
      const path = `${endpoint.path.replace(':id', input.id ?? '')}${search && `?${search}`}`;
      const body = input.body === undefined ? '' : JSON.stringify(input.body);
      const once = async () => {
        const headers: Record<string, string> = {
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(identity &&
            (await signRequest(
              {
                tenantId: identity.tenantId,
                nodeId: identity.nodeId,
                method: endpoint.method,
                path,
                body,
                time: new Date(now.getTime() + skewMs).toISOString(),
                nonce: randomUUID(),
              },
              {
                publicKey: identity.publicKey,
                sign: async (text) => signText(identity, text),
              },
            ))),
        };
        const response = await send(new URL(path, cloudUrl), {
          method: endpoint.method,
          headers,
          ...(body ? { body } : {}),
          redirect: 'error',
          // A large batch takes minutes to apply, and an uplink in the country is slow.
          signal: AbortSignal.timeout(12 * 60_000),
        }).catch(() => {
          throw unreachable();
        });
        const answer: unknown =
          response.status === 204 ? null : await response.json().catch(() => undefined);
        return { response, answer };
      };

      let { response, answer } = await once();
      const refusal = response.ok ? null : problem.safeParse(answer);
      const serverTime = refusal?.data?.params?.serverTime;
      if (refusal?.data?.code === 'device.clock_skew' && typeof serverTime === 'string') {
        skewMs = Date.parse(serverTime) - now.getTime();
        ({ response, answer } = await once());
      }
      if (response.ok) return endpoint.response.parse(answer) as never;
      const known = problem.safeParse(answer);
      if (!known.success || response.status >= 500) throw unreachable();
      throw new AppError(known.data.code as ErrorCode, {
        ...(known.data.params ? { params: known.data.params } : {}),
      });
    },
  };
}
