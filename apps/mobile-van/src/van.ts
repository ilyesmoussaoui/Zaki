import { vanSync, type ErrorCode } from '@zaki/contracts';
import {
  createDeviceKeys,
  createOutbox,
  webCryptoSigner,
  type SyncState,
} from '@zaki/sync-protocol';
import {
  install,
  knownSections,
  prune,
  type Engine,
  type IdentityRow,
  type VanDatabase,
} from './engine/index.js';
import { createSignedClient, enrol } from './sync/client.js';
import { hashPin } from './sync/pin.js';
import { outboxStore } from './sync/store.js';

export const APP_VERSION = '1.0.0';
const PULL_EVERY_MS = 5 * 60_000;

export interface Link {
  readonly sync: SyncState;
  /** False once a call got no answer, until one does. */
  readonly online: boolean;
  readonly lastSyncAt: string | null;
  readonly pulling: boolean;
}

/** The running device: its clock, its key, and the loop that talks to the office. */
export function createVan(db: VanDatabase, identity: IdentityRow) {
  let offset = identity.clockOffsetMs;
  let link: Link = {
    sync: { phase: 'IDLE', pending: 0 },
    online: navigator.onLine,
    lastSyncAt: identity.lastSyncAt,
    pulling: false,
  };
  const listeners = new Set<() => void>();
  const publish = (change: Partial<Link>) => {
    link = { ...link, ...change };
    for (const listener of listeners) listener();
  };
  const engine: Engine = {
    db,
    now: () => Date.now() + offset,
    random: (bytes) => void crypto.getRandomValues(bytes),
    written: () => void flush(),
  };
  const who = { tenantId: identity.tenantId, nodeId: identity.nodeId };

  const setTime = (serverTime: string) => {
    offset = Date.parse(serverTime) - Date.now();
    void db.identity.update('identity', { clockOffsetMs: offset });
  };
  const connected = webCryptoSigner(identity.keys).then((signer) => {
    const call = createSignedClient({ who, signer, now: engine.now, onServerTime: setTime });
    const outbox = createOutbox({
      store: outboxStore(db, who, signer),
      random: Math.random,
      onChange: (sync) => {
        publish({ sync });
      },
      transport: {
        async send(envelopes) {
          const answer = await call(vanSync.envelopes, { envelopes: [...envelopes] });
          publish({ online: answer.ok || answer.problem !== null });
          if (answer.ok) {
            setTime(answer.value.serverTime);
            return { ok: true, receipt: answer.value };
          }
          const code = answer.problem?.code;
          return {
            ok: false,
            kind:
              code === undefined ? 'OFFLINE' : code === 'device.revoked' ? 'REVOKED' : 'REJECTED',
          };
        },
      },
    });
    return { call, outbox };
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  async function flush(): Promise<void> {
    clearTimeout(timer);
    const { outbox } = await connected;
    const state = await outbox.flush();
    if (state.phase === 'WAITING') timer = setTimeout(() => void flush(), state.retryInMs);
    if (state.phase === 'IDLE' && link.online) await touch();
  }
  const touch = async () => {
    const lastSyncAt = new Date(engine.now()).toISOString();
    await db.identity.update('identity', { lastSyncAt });
    publish({ lastSyncAt });
  };

  /** Fetches what changed in the preparation. What the driver did goes up first. */
  async function pull(): Promise<ErrorCode | 'offline' | null> {
    if (link.pulling) return null;
    publish({ pulling: true });
    try {
      await flush();
      const { call } = await connected;
      const answer = await call(vanSync.tour, { known: await knownSections(engine) });
      publish({ online: answer.ok || answer.problem !== null });
      if (!answer.ok) {
        const code = answer.problem?.code;
        // A phone with nothing to send learns it only here.
        if (code === 'device.revoked') {
          publish({ sync: { phase: 'BLOCKED', reason: 'REVOKED', pending: link.sync.pending } });
        }
        return code ?? 'offline';
      }
      setTime(answer.value.serverTime);
      await install(engine, answer.value.sections);
      await touch();
      return null;
    } finally {
      publish({ pulling: false });
    }
  }

  return {
    engine,
    identity,
    link: () => link,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    pull,
    /** Starts the loop. Returns the function that stops it. */
    start(): () => void {
      const wake = () => {
        if (document.visibilityState === 'visible') void pull();
      };
      const lost = () => {
        publish({ online: false });
      };
      window.addEventListener('online', wake);
      window.addEventListener('offline', lost);
      document.addEventListener('visibilitychange', wake);
      const repeat = setInterval(wake, PULL_EVERY_MS);
      void prune(engine).then(pull);
      return () => {
        window.removeEventListener('online', wake);
        window.removeEventListener('offline', lost);
        document.removeEventListener('visibilitychange', wake);
        clearInterval(repeat);
        clearTimeout(timer);
      };
    },
  };
}
export type Van = ReturnType<typeof createVan>;

/** Makes this phone a van. Its key is created here and its private half never leaves. */
export async function enrolDevice(
  db: VanDatabase,
  input: { readonly tenant: string; readonly code: string; readonly pin: string },
): Promise<ErrorCode | 'offline' | null> {
  const keys = await createDeviceKeys();
  const signer = await webCryptoSigner(keys);
  const answer = await enrol({
    tenant: input.tenant,
    code: input.code,
    publicKey: signer.publicKey,
    appVersion: APP_VERSION,
  });
  if (!answer.ok) return answer.problem?.code ?? 'offline';
  const { tenantId, nodeId, code, companyName, serverTime } = answer.value;
  await db.identity.put({
    key: 'identity',
    tenantId,
    nodeId,
    code,
    companyName,
    keys,
    pin: await hashPin(input.pin),
    clockOffsetMs: Date.parse(serverTime) - Date.now(),
    lastSyncAt: null,
  });
  // Asks the browser not to evict a day of unsent sales when the phone is short of space.
  await navigator.storage?.persist?.();
  return null;
}
