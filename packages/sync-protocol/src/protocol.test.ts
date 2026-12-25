import type { Envelope } from '@zaki/contracts';
import { envelope as envelopeSchema } from '@zaki/contracts';
import { describe, expect, it } from 'vitest';
import {
  createOutbox,
  isRequestSigned,
  receive,
  retryDelay,
  signRequest,
  verifyEnvelope,
  verifySignature,
  type SendResult,
} from './index.js';
import { genesis, testDevice, testOffice, testOutboxStore, WHO } from './testing.js';

const NOW = '2027-01-04T18:00:00.000Z';

/** Always the same numbers, so a failure can be replayed. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

describe('an envelope', () => {
  it('passes the shared schema and its own checks', async () => {
    const device = await testDevice();
    const sent = await device.write(3, { client: 'Supérette الزيتون', total: '16636.2000' });
    expect(envelopeSchema.parse(JSON.parse(JSON.stringify(sent)))).toEqual(sent);
    const checked = await verifyEnvelope(WHO, device.signer.publicKey, genesis, sent);
    expect(checked).toMatchObject({ ok: true, head: { sequenceNo: 3n } });
  });

  it('is signed the same way every time, which is how a repeat is recognised', async () => {
    const device = await testDevice();
    expect(await device.signer.sign('x')).toBe(await device.signer.sign('x'));
  });

  it.each<[string, (e: Envelope) => Envelope, string]>([
    ['the payload', (e) => ({ ...e, payload: { note: 'autre' } }), 'SIGNATURE_INVALID'],
    ['the date', (e) => ({ ...e, createdAt: NOW }), 'SIGNATURE_INVALID'],
    ['the position', (e) => ({ ...e, nodeSeq: '2' }), 'SIGNATURE_INVALID'],
    ['a number in JSON', (e) => ({ ...e, payload: { total: 12 } }), 'PAYLOAD_NOT_CANONICAL'],
    ['a dropped record', (e) => ({ ...e, records: e.records.slice(1) }), 'SIGNATURE_INVALID'],
    [
      'the hashed text',
      (e) => ({ ...e, records: e.records.map((r) => ({ ...r, canonicalText: '{}' })) }),
      'RECORD_PAYLOAD_MISMATCH',
    ],
    [
      'a record id',
      (e) => ({ ...e, records: e.records.map((r) => ({ ...r, recordId: WHO.nodeId })) }),
      'RECORD_HASH_MISMATCH',
    ],
    [
      'a record signature',
      (e) => ({ ...e, records: e.records.map((r) => ({ ...r, signature: e.signature })) }),
      'RECORD_SIGNATURE_INVALID',
    ],
  ])('is refused when someone changes %s', async (_, change, reason) => {
    const device = await testDevice();
    const sent = change(await device.write(2));
    expect(await verifyEnvelope(WHO, device.signer.publicKey, genesis, sent)).toEqual({
      ok: false,
      reason,
    });
  });

  it('cannot be passed off as another device, tenant or key', async () => {
    const device = await testDevice();
    const other = await testDevice();
    const sent = await device.write();
    const key = device.signer.publicKey;
    const invalid = { ok: false, reason: 'SIGNATURE_INVALID' };
    const moved = { ...WHO, nodeId: WHO.tenantId };
    expect(await verifyEnvelope(moved, key, genesis, sent)).toEqual(invalid);
    expect(await verifyEnvelope(WHO, other.signer.publicKey, genesis, sent)).toEqual(invalid);
  });
});

describe('the receiver', () => {
  it('converges with repeats, reordering and holes', async () => {
    const device = await testDevice();
    for (let i = 0; i < 40; i += 1) await device.write(1 + (i % 3));
    const next = random(7);
    const office = testOffice(device.signer.publicKey);
    let rounds = 0;
    while (office.stored.size < 40) {
      rounds += 1;
      expect(rounds).toBeLessThan(500);
      const batch = device.envelopes.filter(() => next() < 0.5).sort(() => next() - 0.5);
      const receipt = await receive(office.store, [...batch, ...batch.slice(0, 2)], NOW);
      expect(receipt.status).toBe('OK');
      expect(receipt.acknowledged).toBe(String(office.stored.size));
    }
    expect([...office.stored.values()]).toEqual(device.envelopes);
  });

  it('acknowledges a repeat without applying it twice', async () => {
    const device = await testDevice();
    await device.write();
    let applied = 0;
    const office = testOffice(device.signer.publicKey, () => {
      applied += 1;
      return null;
    });
    await receive(office.store, device.envelopes, NOW);
    const second = await receive(office.store, device.envelopes, NOW);
    expect(second).toMatchObject({ acknowledged: '1', status: 'OK' });
    expect(applied).toBe(1);
  });

  it('stops the stream at a forgery and keeps what came before', async () => {
    const device = await testDevice();
    for (let i = 0; i < 4; i += 1) await device.write();
    const forged = device.envelopes.map((e) =>
      e.nodeSeq === '3' ? { ...e, payload: { note: 'forge' } } : e,
    );
    const office = testOffice(device.signer.publicKey);
    const stopped = {
      acknowledged: '2',
      status: 'QUARANTINED',
      quarantine: { nodeSeq: '3', reason: 'SIGNATURE_INVALID' },
    };
    expect(await receive(office.store, forged, NOW)).toMatchObject(stopped);
    // The genuine envelopes do not clear it either: a person has to look.
    expect(await receive(office.store, device.envelopes, NOW)).toMatchObject(stopped);
  });

  it('sees a device that reuses a position, as after restoring an old copy of its storage', async () => {
    const device = await testDevice();
    await device.write();
    const office = testOffice(device.signer.publicKey);
    await receive(office.store, device.envelopes, NOW);
    device.envelopes.length = 0;
    const again = await device.write(1, { note: 'autre vente' });
    expect(await receive(office.store, [again], NOW)).toMatchObject({
      quarantine: { nodeSeq: '1', reason: 'SEQUENCE_REUSED' },
    });
  });

  it('detects a chain that skips a record, even when every signature is good', async () => {
    const device = await testDevice();
    const first = await device.write();
    const second = await device.write();
    const office = testOffice(device.signer.publicKey);
    await receive(office.store, [first], NOW);
    const node = office.state();
    const store = { ...office.store, load: async () => ({ ...node, head: genesis }) };
    expect(await receive(store, [second], NOW)).toMatchObject({
      quarantine: { reason: 'CHAIN_SEQUENCE_BROKEN' },
    });
  });
});

describe('the outbox', () => {
  const offline: SendResult = { ok: false, kind: 'OFFLINE' };

  it('delivers everything over a line that drops requests and answers', async () => {
    const device = await testDevice();
    for (let i = 0; i < 90; i += 1) await device.write();
    const office = testOffice(device.signer.publicKey);
    const next = random(42);
    const outbox = createOutbox({
      store: testOutboxStore(device),
      random: () => 0,
      transport: {
        send: async (batch) => {
          if (next() < 0.3) return offline;
          const receipt = await receive(office.store, batch, NOW);
          // Received, but the answer is lost: the worst case for duplicates.
          return next() < 0.3 ? offline : { ok: true, receipt };
        },
      },
    });
    let state = await outbox.flush();
    for (let i = 0; state.phase !== 'IDLE' && i < 200; i += 1) state = await outbox.flush();
    expect(state).toEqual({ phase: 'IDLE', pending: 0 });
    expect([...office.stored.values()]).toEqual(device.envelopes);
  });

  it('waits longer after each failure, and starts over after a success', async () => {
    expect([1, 2, 3, 4, 9].map((n) => retryDelay(n, 0))).toEqual([
      5_000, 15_000, 60_000, 300_000, 300_000,
    ]);
    expect(retryDelay(1, 0.999)).toBeLessThan(6_500);
    const device = await testDevice();
    await device.write();
    const office = testOffice(device.signer.publicKey);
    let online = false;
    const outbox = createOutbox({
      store: testOutboxStore(device),
      random: () => 0,
      transport: {
        send: async (batch) =>
          online ? { ok: true, receipt: await receive(office.store, batch, NOW) } : offline,
      },
    });
    expect(await outbox.flush()).toMatchObject({ phase: 'WAITING', pending: 1, retryInMs: 5_000 });
    expect(await outbox.flush()).toMatchObject({ retryInMs: 15_000 });
    online = true;
    expect(await outbox.flush()).toEqual({ phase: 'IDLE', pending: 0 });
    online = false;
    await device.write();
    expect(await outbox.flush()).toMatchObject({ retryInMs: 5_000 });
  });

  it('includes a sale made while an earlier one is being sent', async () => {
    const device = await testDevice();
    await device.write();
    const office = testOffice(device.signer.publicKey);
    let calls = 0;
    const outbox = createOutbox({
      store: testOutboxStore(device),
      random: () => 0,
      transport: {
        send: async (batch) => {
          calls += 1;
          if (calls === 1) {
            await device.write();
            void outbox.flush();
          }
          return { ok: true, receipt: await receive(office.store, batch, NOW) };
        },
      },
    });
    expect(await outbox.flush()).toEqual({ phase: 'IDLE', pending: 0 });
    expect(office.stored.size).toBe(2);
  });

  const answering = async (acknowledged: string, written = 1, pruned = 0n) => {
    const device = await testDevice();
    for (let i = 0; i < written; i += 1) await device.write();
    const store = testOutboxStore(device);
    if (pruned) {
      await store.acknowledge(pruned);
      store.pruned = pruned;
    }
    return createOutbox({
      store,
      random: () => 0,
      transport: {
        send: async () => ({
          ok: true,
          receipt: { acknowledged, status: 'OK', quarantine: null, serverTime: NOW },
        }),
      },
    }).flush();
  };

  it('stops when the office knows records the device has lost', async () => {
    expect(await answering('5')).toMatchObject({ phase: 'BLOCKED', reason: 'DEVICE_BEHIND' });
  });

  it('stops when the office lost records the device already deleted', async () => {
    expect(await answering('1', 4, 3n)).toMatchObject({
      phase: 'BLOCKED',
      reason: 'SERVER_BEHIND',
    });
  });

  it('resends to an office restored from a backup', async () => {
    const device = await testDevice();
    for (let i = 0; i < 6; i += 1) await device.write();
    const store = testOutboxStore(device);
    await store.acknowledge(4n);
    const office = testOffice(device.signer.publicKey);
    await receive(office.store, device.envelopes.slice(0, 2), NOW);
    const outbox = createOutbox({
      store,
      random: () => 0,
      transport: {
        send: async (batch) => ({ ok: true, receipt: await receive(office.store, batch, NOW) }),
      },
    });
    expect(await outbox.flush()).toEqual({ phase: 'IDLE', pending: 0 });
    expect(office.stored.size).toBe(6);
  });

  it('stops for good when the key is refused', async () => {
    const device = await testDevice();
    await device.write();
    const outbox = createOutbox({
      store: testOutboxStore(device),
      random: () => 0,
      transport: { send: async () => ({ ok: false, kind: 'REVOKED' }) },
    });
    expect(await outbox.flush()).toEqual({ phase: 'BLOCKED', pending: 1, reason: 'REVOKED' });
  });
});

describe('a signed request', () => {
  const request = {
    ...WHO,
    method: 'POST',
    path: '/sync/v1/envelopes?x=1',
    body: '{"a":"é"}',
    time: NOW,
    nonce: 'n0nce-abcdefgh',
  };

  it('covers method, address, body, device, time and nonce', async () => {
    const { signer } = await testDevice();
    const headers = await signRequest(request, signer);
    const signature = headers['x-zaki-signature'] ?? '';
    expect(await isRequestSigned(request, signature, signer.publicKey)).toBe(true);
    for (const change of [
      { method: 'GET' },
      { path: '/sync/v1/envelopes' },
      { body: '{"a":"e"}' },
      { nodeId: WHO.tenantId },
      { tenantId: WHO.nodeId },
      { time: '2027-01-04T18:00:00.001Z' },
      { nonce: 'n0nce-abcdefgi' },
    ]) {
      expect(
        await isRequestSigned({ ...request, ...change }, signature, signer.publicKey),
        JSON.stringify(change),
      ).toBe(false);
    }
  });

  it('survives garbage instead of a key or signature', async () => {
    expect(await verifySignature('x', '', '')).toBe(false);
    expect(await verifySignature('x', '*'.repeat(86), 'A'.repeat(43))).toBe(false);
    expect(await verifySignature('x', 'A'.repeat(86), 'A'.repeat(43))).toBe(false);
  });
});
