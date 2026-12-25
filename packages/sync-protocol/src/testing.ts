import type { Envelope, QuarantineReason } from '@zaki/contracts';
import { canonicalize, sha256Hex, type CanonicalValue } from '@zaki/fiscal-engine';
import {
  recordHashOf,
  signEnvelope,
  type ChainHead,
  type NodeIdentity,
  type UnsignedEnvelope,
} from './envelope.js';
import type { InboxNode, InboxStore } from './inbox.js';
import { createDeviceKeys, webCryptoSigner, type Signer } from './keys.js';
import type { OutboxStore } from './outbox.js';

/** A device and an office in memory, for tests of anything that travels between them. */
export const WHO: NodeIdentity = {
  tenantId: '0193f000-0000-7000-8000-000000000001',
  nodeId: '0193f000-0000-7000-8000-000000000003',
};
const CHAIN = '0193f000-0000-7000-8000-000000000004';
const AT = '2027-01-04T08:15:30.120Z';
const id = (n: number) => `0193f000-0000-7000-8000-${String(n).padStart(12, '0')}`;

export const genesis: ChainHead = {
  chainId: CHAIN,
  sequenceNo: 0n,
  recordHash: sha256Hex(`genesis ${CHAIN}`),
};

export interface TestDevice {
  readonly signer: Signer;
  readonly envelopes: Envelope[];
  /** Writes one action that adds `records` entries to the chain. */
  write(records?: number, payload?: Record<string, CanonicalValue>): Promise<Envelope>;
}

export async function testDevice(who: NodeIdentity = WHO): Promise<TestDevice> {
  const signer = await webCryptoSigner(await createDeviceKeys());
  const envelopes: Envelope[] = [];
  let head = genesis;
  return {
    signer,
    envelopes,
    async write(count = 1, payload = { note: 'vente' }) {
      const nodeSeq = envelopes.length + 1;
      const records: UnsignedEnvelope['records'][number][] = [];
      for (let i = 0; i < count; i += 1) {
        const canonicalText = canonicalize({ schema: 'test.v1', text: `${nodeSeq}/${i} ملاحظة` });
        const link = {
          recordType: 'sales_document' as const,
          recordId: id(nodeSeq * 10 + i),
          documentNumber: `BL-V03-2027-${String(nodeSeq).padStart(6, '0')}`,
          sequenceNo: String(head.sequenceNo + 1n),
          occurredAt: AT,
          canonicalText,
          payloadHash: sha256Hex(canonicalText),
          prevHash: head.recordHash,
        };
        const recordHash = recordHashOf(CHAIN, link);
        records.push({ ...link, recordHash });
        head = { chainId: CHAIN, sequenceNo: head.sequenceNo + 1n, recordHash };
      }
      const envelope = await signEnvelope(
        who,
        {
          protocol: '1',
          nodeSeq: String(nodeSeq),
          type: 'van.sale.v1',
          createdAt: AT,
          payload,
          records,
        },
        signer,
      );
      envelopes.push(envelope);
      return envelope;
    },
  };
}

export interface TestOffice {
  readonly store: InboxStore;
  readonly stored: Map<bigint, Envelope>;
  readonly state: () => InboxNode;
}

export function testOffice(
  publicKey: string,
  apply: (envelope: Envelope) => QuarantineReason | null = () => null,
): TestOffice {
  const stored = new Map<bigint, Envelope>();
  let node: InboxNode = { ...WHO, publicKey, lastNodeSeq: 0n, head: genesis, quarantine: null };
  return {
    stored,
    state: () => node,
    store: {
      load: async () => node,
      signatureOf: async (seq) => stored.get(seq)?.signature ?? null,
      accept: async (envelope, head) => {
        const refused = apply(envelope);
        if (refused) return refused;
        stored.set(BigInt(envelope.nodeSeq), envelope);
        node = { ...node, head, lastNodeSeq: BigInt(envelope.nodeSeq) };
        return null;
      },
      quarantine: async (envelope, reason) => {
        node = { ...node, quarantine: { nodeSeq: BigInt(envelope.nodeSeq), reason } };
      },
    },
  };
}

export function testOutboxStore(device: TestDevice): OutboxStore & { pruned: bigint } {
  let acknowledged = 0n;
  return {
    pruned: 0n,
    acknowledged: async () => acknowledged,
    written: async () => BigInt(device.envelopes.length),
    async read(after, limit) {
      const from = after > this.pruned ? after : this.pruned;
      return device.envelopes.slice(Number(from), Number(from) + limit);
    },
    acknowledge: async (upTo) => {
      acknowledged = upTo;
    },
  };
}
