import type { Envelope, SyncReceipt } from '@zaki/contracts';

export interface OutboxStore {
  /** Highest `nodeSeq` the office has acknowledged. */
  acknowledged(): Promise<bigint>;
  /** Highest `nodeSeq` written on this device. */
  written(): Promise<bigint>;
  /** Signed envelopes after `after`, in order, without a hole. */
  read(after: bigint, limit: number): Promise<readonly Envelope[]>;
  acknowledge(upTo: bigint): Promise<void>;
}

/** Why sending stopped for good. Selling goes on; the office has to act. */
export type Blocked =
  /** The office found a record that does not match its hash. */
  | 'QUARANTINED'
  /** The key is refused: the device was replaced or withdrawn. */
  | 'REVOKED'
  /** The office knows records this device no longer has: its storage was wiped or restored. */
  | 'DEVICE_BEHIND'
  /** The office lost records that this device has already deleted. */
  | 'SERVER_BEHIND';

export type SendFailure =
  { readonly kind: 'OFFLINE' } | { readonly kind: 'REVOKED' } | { readonly kind: 'REJECTED' };

export type SendResult =
  { readonly ok: true; readonly receipt: SyncReceipt } | ({ readonly ok: false } & SendFailure);

export interface Transport {
  send(batch: readonly Envelope[]): Promise<SendResult>;
}

export type SyncState =
  | { readonly phase: 'IDLE'; readonly pending: number }
  | { readonly phase: 'SENDING'; readonly pending: number }
  | { readonly phase: 'WAITING'; readonly pending: number; readonly retryInMs: number }
  | { readonly phase: 'BLOCKED'; readonly pending: number; readonly reason: Blocked };

const MAX_ENVELOPES = 25;
/** Under the server's 2 MB body limit, with room for headers and escaping. */
const MAX_BYTES = 1_200_000;
const RETRY_MS = [5_000, 15_000, 60_000, 300_000] as const;

/** `jitter` in [0, 1) keeps twenty vans that return to the depot together from calling together. */
export const retryDelay = (failures: number, jitter: number): number => {
  const base = RETRY_MS[Math.min(failures, RETRY_MS.length) - 1] ?? RETRY_MS[0];
  return Math.round(base * (1 + jitter * 0.3));
};

function takeBatch(envelopes: readonly Envelope[]): readonly Envelope[] {
  const batch: Envelope[] = [];
  let bytes = 0;
  for (const envelope of envelopes) {
    bytes += JSON.stringify(envelope).length * 2;
    // One oversized envelope still travels alone.
    if (batch.length > 0 && bytes > MAX_BYTES) break;
    batch.push(envelope);
  }
  return batch;
}

export interface OutboxOptions {
  readonly store: OutboxStore;
  readonly transport: Transport;
  readonly random: () => number;
  readonly onChange?: (state: SyncState) => void;
}

/**
 * Sends what the device wrote, in order, until the office has everything. It holds no timer:
 * the caller runs `flush` again after `retryInMs`, when a sale is made or when the network
 * returns. Calls made while one is running join it.
 */
export function createOutbox({ store, transport, random, onChange }: OutboxOptions) {
  let running: Promise<SyncState> | null = null;
  let again = false;
  let failures = 0;
  let state: SyncState = { phase: 'IDLE', pending: 0 };

  const publish = (next: SyncState): SyncState => {
    state = next;
    onChange?.(next);
    return next;
  };
  const pending = async () => Number((await store.written()) - (await store.acknowledged()));

  const run = async (): Promise<SyncState> => {
    for (;;) {
      again = false;
      const from = await store.acknowledged();
      const batch = takeBatch(await store.read(from, MAX_ENVELOPES));
      if (batch.length === 0) {
        if (again) continue;
        failures = 0;
        return publish({ phase: 'IDLE', pending: await pending() });
      }
      publish({ phase: 'SENDING', pending: await pending() });
      const result = await transport.send(batch);
      if (!result.ok) {
        if (result.kind === 'REVOKED') {
          return publish({ phase: 'BLOCKED', pending: await pending(), reason: 'REVOKED' });
        }
        failures += 1;
        const retryInMs = retryDelay(failures, random());
        return publish({ phase: 'WAITING', pending: await pending(), retryInMs });
      }
      const { receipt } = result;
      const upTo = BigInt(receipt.acknowledged);
      const block = async (reason: Blocked) =>
        publish({ phase: 'BLOCKED', pending: await pending(), reason });
      if (upTo > (await store.written())) return block('DEVICE_BEHIND');
      // A server restored from a backup asks for older records again. We resend what we kept.
      const [oldest] = await store.read(upTo, 1);
      if (upTo < from && (!oldest || BigInt(oldest.nodeSeq) !== upTo + 1n)) {
        return block('SERVER_BEHIND');
      }
      await store.acknowledge(upTo);
      if (receipt.status === 'QUARANTINED') return block('QUARANTINED');
      if (upTo === from) {
        // Nothing moved and nothing is wrong. Try later instead of sending the same bytes at once.
        failures += 1;
        return publish({
          phase: 'WAITING',
          pending: await pending(),
          retryInMs: retryDelay(failures, random()),
        });
      }
      failures = 0;
    }
  };

  return {
    state: (): SyncState => state,
    flush(): Promise<SyncState> {
      again = true;
      running ??= run().finally(() => {
        running = null;
      });
      return running;
    },
  };
}
export type Outbox = ReturnType<typeof createOutbox>;
