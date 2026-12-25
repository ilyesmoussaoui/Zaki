import type { Envelope } from '@zaki/contracts';
import {
  envelopeText,
  type NodeIdentity,
  type OutboxStore,
  type Signer,
} from '@zaki/sync-protocol';
import { outboxKey, type VanDatabase } from '../engine/database.js';
import type { OutboxRow } from '../engine/records.js';

/**
 * Signs what an action wrote. WebCrypto cannot run inside a database transaction, so this comes
 * after. The content was frozen and hashed by the action, so a phone that stops in between
 * finds the unsigned row again and gives it the same signature.
 */
export async function signRow(
  db: VanDatabase,
  who: NodeIdentity,
  signer: Signer,
  row: OutboxRow,
): Promise<Envelope> {
  const signatures = row.signatures ?? {
    records: await Promise.all(row.envelope.records.map((r) => signer.sign(r.recordHash))),
    envelope: await signer.sign(envelopeText(who, row.envelope)),
  };
  if (!row.signatures) await db.outbox.update(row.key, { signatures });
  return {
    ...row.envelope,
    records: row.envelope.records.map((r, i) => ({
      ...r,
      signature: signatures.records[i] ?? '',
    })),
    signature: signatures.envelope,
  };
}

export const outboxStore = (db: VanDatabase, who: NodeIdentity, signer: Signer): OutboxStore => {
  const state = async () => {
    const row = await db.state.get('device');
    return { written: BigInt(row?.nodeSeq ?? '0'), acknowledged: BigInt(row?.acknowledged ?? '0') };
  };
  return {
    acknowledged: async () => (await state()).acknowledged,
    written: async () => (await state()).written,
    async read(after, limit) {
      const rows = await db.outbox.where('key').above(outboxKey(after)).limit(limit).sortBy('key');
      const envelopes: Envelope[] = [];
      let expected = after + 1n;
      for (const row of rows) {
        if (BigInt(row.nodeSeq) !== expected) break;
        envelopes.push(await signRow(db, who, signer, row));
        expected += 1n;
      }
      return envelopes;
    },
    async acknowledge(upTo) {
      await db.state.update('device', { acknowledged: upTo.toString() });
    },
  };
};
