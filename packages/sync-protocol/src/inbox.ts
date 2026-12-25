import type { Envelope, QuarantineReason, SyncReceipt } from '@zaki/contracts';
import { verifyEnvelope, type ChainHead, type NodeIdentity } from './envelope.js';

/** What the receiver knows about a device. Read under a lock on the device's row. */
export interface InboxNode extends NodeIdentity {
  readonly publicKey: string;
  readonly lastNodeSeq: bigint;
  readonly head: ChainHead;
  /** Set once the stream is broken. Nothing is accepted until a person has looked at it. */
  readonly quarantine: { readonly nodeSeq: bigint; readonly reason: QuarantineReason } | null;
}

export interface InboxStore {
  /** Locks the device and returns its state. */
  load(): Promise<InboxNode>;
  /** The signature stored for an earlier envelope, to tell a repeat from a forgery. */
  signatureOf(nodeSeq: bigint): Promise<string | null>;
  /**
   * Stores the envelope and applies it, in the transaction that also moves `lastNodeSeq` and the
   * chain head. Returns a reason when the content contradicts its own hashes. A broken business
   * rule is never a reason: the goods have already left the truck.
   */
  accept(envelope: Envelope, head: ChainHead): Promise<QuarantineReason | null>;
  quarantine(envelope: Envelope, reason: QuarantineReason): Promise<void>;
}

/**
 * Takes a batch in any order, with repeats and holes, and always converges: what is already
 * stored is acknowledged again, what follows a hole waits, a forgery stops the stream.
 */
export async function receive(
  store: InboxStore,
  batch: readonly Envelope[],
  serverTime: string,
): Promise<SyncReceipt> {
  const node = await store.load();
  let { lastNodeSeq: last, head, quarantine } = node;
  const answer = (): SyncReceipt => ({
    acknowledged: String(last),
    status: quarantine ? 'QUARANTINED' : 'OK',
    quarantine: quarantine && { nodeSeq: String(quarantine.nodeSeq), reason: quarantine.reason },
    serverTime,
  });
  const stop = async (envelope: Envelope, reason: QuarantineReason) => {
    quarantine = { nodeSeq: BigInt(envelope.nodeSeq), reason };
    await store.quarantine(envelope, reason);
    return answer();
  };
  if (quarantine) return answer();

  const ordered = [...batch].sort((a, b) => (BigInt(a.nodeSeq) < BigInt(b.nodeSeq) ? -1 : 1));
  for (const envelope of ordered) {
    const seq = BigInt(envelope.nodeSeq);
    if (seq <= last) {
      // Ed25519 signatures are deterministic: the same content always has the same signature.
      const known = await store.signatureOf(seq);
      if (known !== envelope.signature) return stop(envelope, 'SEQUENCE_REUSED');
      continue;
    }
    if (seq > last + 1n) break;
    const checked = await verifyEnvelope(node, node.publicKey, head, envelope);
    if (!checked.ok) return stop(envelope, checked.reason);
    const refused = await store.accept(envelope, checked.head);
    if (refused) return stop(envelope, refused);
    last = seq;
    head = checked.head;
  }
  return answer();
}
