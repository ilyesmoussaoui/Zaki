import { envelope as envelopeSchema, type Envelope, type QuarantineReason } from '@zaki/contracts';
import { ChainVerifier, D, sum, toAmount } from '@zaki/fiscal-engine';
import { printSnapshot, renderDocument } from '@zaki/print';
import { createOutbox, receive, type InboxNode } from '@zaki/sync-protocol';
import { expect, it } from 'vitest';
import {
  addStop,
  arrive,
  closeTour,
  collect,
  countedCash,
  leave,
  sell,
  spend,
  startTour,
  takeBack,
  type Counts,
} from '../src/engine/index.js';
import { cart, phone, productOf, visitOf, type Phone } from './kit.js';

interface Body {
  readonly method: string;
  readonly direction: string;
  readonly amount: string;
  readonly movements: readonly { readonly product_id: string; readonly quantity: string }[];
}

/** Notes for an amount that ends on a whole dinar, plus what is left. */
function notes(amount: string): { counts: Counts; left: string } {
  let left = D(amount);
  const counts: Record<string, number> = {};
  for (const value of ['2000', '1000', '500', '200', '100', '50', '20', '10', '5', '2', '1']) {
    const n = left.divToInt(value);
    counts[value] = Number(n.toFixed(0));
    left = left.minus(n.times(value));
  }
  return { counts, left: toAmount(left) };
}

/** The office: checks every hash and signature, then adds up what the envelopes say. */
async function office(p: Phone, networkFails: () => boolean) {
  const stored = new Map<bigint, Envelope>();
  const chain = p.day.device.chain;
  const node: { value: InboxNode } = {
    value: {
      ...p.who,
      publicKey: p.signer.publicKey,
      lastNodeSeq: 0n,
      head: { chainId: chain.chainId, sequenceNo: 0n, recordHash: chain.recordHash },
      quarantine: null,
    },
  };
  const reasons: QuarantineReason[] = [];
  const outbox = createOutbox({
    store: p.store,
    random: () => 0,
    transport: {
      async send(batch) {
        if (networkFails()) return { ok: false, kind: 'OFFLINE' };
        // What crosses the network is text, checked against the public contract.
        const sent = batch.map((e) => envelopeSchema.parse(JSON.parse(JSON.stringify(e))));
        const receipt = await receive(
          {
            load: () => Promise.resolve(node.value),
            signatureOf: (seq) => Promise.resolve(stored.get(seq)?.signature ?? null),
            accept: (e, head) => {
              stored.set(BigInt(e.nodeSeq), e);
              node.value = { ...node.value, lastNodeSeq: BigInt(e.nodeSeq), head };
              return Promise.resolve(null);
            },
            quarantine: (_, reason) => {
              reasons.push(reason);
              return Promise.resolve();
            },
          },
          sent,
          '2027-01-04T18:00:00.000Z',
        );
        // The answer may be lost although everything was stored.
        return networkFails() ? { ok: false, kind: 'OFFLINE' } : { ok: true, receipt };
      },
    },
  });
  return { outbox, stored, reasons };
}

it('works a whole day in airplane mode and reconciles to zero', async () => {
  const p = await phone();
  const { engine, db } = p;
  await startTour(engine, { checks: [], openingCash: '5000', odometer: 48_210 });

  // Cash sale, paid to the dinar with its stamp duty.
  const olives = await visitOf(p, 'C-0104');
  await arrive(engine, {
    visitId: olives,
    gps: {
      latitude: '36.721400',
      longitude: '3.185200',
      accuracy: '12',
      at: '2027-01-04T07:10:00.000Z',
    },
  });
  const first = await sell(engine, {
    id: '01950000-0000-7000-8000-000000000001',
    visitId: olives,
    lines: cart(p, { 'BOI-ORG-100': 8, 'EAU-MIN-150': 15, 'CAF-MOU-250': 1 }),
    payment: { method: 'CASH', handedOver: '17000' },
  });
  // 15 packs of water reach the 2 % step: 5 640 + 2 528.40 + 5 760 = 13 928.40 HT, 16 574.80 TTC.
  expect(first.number).toBe('BL-V03-2027-000001');
  expect(first.change).toBe('259.2000');
  await leave(engine, { visitId: olives });

  // Sold on credit, then an old debt collected with a round sum.
  const baraka = await visitOf(p, 'C-0118');
  await sell(engine, {
    id: '01950000-0000-7000-8000-000000000002',
    visitId: baraka,
    lines: cart(p, { 'HUI-TOU-500': 6, 'BIS-CHO-030': 10 }),
    payment: null,
  });
  const receipt = await collect(engine, {
    visitId: baraka,
    payment: { method: 'CASH', handedOver: '30400' },
  });
  expect(receipt.change).toBe('100.0000');

  // A check, goods brought back, fuel, a closed shop, and a client who was not planned.
  await collect(engine, {
    visitId: await visitOf(p, 'C-0121'),
    payment: {
      method: 'CHECK',
      amount: '8400',
      check: { number: '0045812', bankName: 'BNA', dueDate: '2027-01-04' },
    },
  });
  const milk = productOf(p, 'LAI-UHT-100');
  await takeBack(engine, {
    visitId: baraka,
    reason: 'Cartons abîmés',
    lines: [
      { productId: milk.id, packagingId: milk.salesPackagingId, quantity: '2', resalable: false },
      { productId: milk.id, packagingId: milk.salesPackagingId, quantity: '1', resalable: true },
    ],
  });
  await spend(engine, {
    categoryId: p.day.expenseCategories[0]?.id ?? '',
    amount: '1200',
    label: '',
  });
  await leave(engine, { visitId: await visitOf(p, 'C-0140'), outcome: 'CLOSED_SHOP' });
  const hydra = await addStop(engine, p.day.clients.at(-1)?.id ?? '');
  await sell(engine, {
    id: '01950000-0000-7000-8000-000000000003',
    visitId: hydra,
    lines: cart(p, { 'TOM-CON-400': 4 }),
    payment: { method: 'CASH', handedOver: '5000' },
  });

  // Evening: everything counted is what the phone expects.
  const stock = await db.stock.toArray();
  const { counts, left } = notes((await db.state.get('device'))?.cash.balance ?? '0');
  expect(D(left).lt(1)).toBe(true);
  const result = await closeTour(engine, {
    stock: stock.map((s) => ({ key: s.key, counted: s.onHand })),
    counts,
    checks: { count: 1, amount: '8400' },
    odometer: 48_296,
    reason: D(left).isZero() ? '' : 'Centimes',
  });
  expect(result.stockIsRight).toBe(true);
  expect(result.cashDifference).toBe(toAmount(D(left).neg()));

  // Every page prints on both widths, in both languages.
  for (const row of await db.journal.toArray()) {
    if (row.print === null) continue;
    const snapshot = printSnapshot.parse(row.print);
    expect(
      renderDocument(snapshot, { locale: 'fr', paper: 'THERMAL_80', fontCss: '' }).html,
    ).toContain('<');
    renderDocument(snapshot, { locale: 'ar', paper: 'THERMAL_58', fontCss: '' });
  }

  // Back at the depot, on a network that loses every third call or answer.
  let calls = 0;
  const home = await office(p, () => (calls += 1) % 3 === 0);
  for (let tries = 0; tries < 20; tries += 1) {
    if ((await home.outbox.flush()).phase === 'IDLE') break;
  }
  const state = await db.state.get('device');
  expect(home.reasons).toEqual([]);
  expect(state?.acknowledged).toBe(state?.nodeSeq);
  expect(home.stored.size).toBe(Number(state?.nodeSeq));

  // The office adds up the envelopes on its own, without looking at the phone.
  const links = [...home.stored.values()].flatMap((e) => e.records);
  expect(new Set(links.map((l) => l.sequenceNo)).size).toBe(links.length);
  const bodies = links.map((l) => ({
    type: l.recordType,
    body: JSON.parse(l.canonicalText) as Body,
  }));
  const goods = new Map<string, ReturnType<typeof D>>();
  const move = (product: string, quantity: string) =>
    goods.set(product, (goods.get(product) ?? D('0')).plus(quantity));
  for (const line of p.day.tour?.load ?? []) move(line.productId, line.quantity);
  for (const { type, body } of bodies) {
    if (type !== 'stock_operation') continue;
    for (const m of body.movements) move(m.product_id, m.quantity);
  }
  const closing = [...home.stored.values()].at(-1)?.payload as {
    counted: { productId: string; counted: string; damaged: string }[];
  };
  for (const c of closing.counted) {
    move(c.productId, D(c.counted).neg().toFixed());
    move(c.productId, D(c.damaged).neg().toFixed());
  }
  expect([...goods.values()].every((g) => g.isZero())).toBe(true);

  const cash = bodies.filter(
    ({ type, body }) => type === 'treasury_transaction' && body.method === 'CASH',
  );
  const drawer = sum(
    cash.map(({ body }) => (body.direction === 'IN' ? D(body.amount) : D(body.amount).neg())),
  );
  expect(drawer.plus('5000').minus(countedCash(counts)).isZero()).toBe(true);

  const { chain } = p.day.device;
  const verifier = new ChainVerifier({ chainId: chain.chainId, genesis: chain.recordHash });
  expect(links.flatMap((l) => verifier.check(l))).toEqual([]);
  expect(state && verifier.finish(state.head)).toEqual([]);
});
