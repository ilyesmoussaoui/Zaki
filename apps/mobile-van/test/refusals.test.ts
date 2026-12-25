import { D } from '@zaki/fiscal-engine';
import { describe, expect, it } from 'vitest';
import { asUpdates, sampleDay } from '../mock/day.js';
import {
  closeCashDay,
  closeTour,
  collect,
  install,
  leave,
  sell,
  spend,
  startTour,
  type Refusal,
} from '../src/engine/index.js';
import { cart, phone, productOf, visitOf, type Phone } from './kit.js';

let sale = 0;
const newId = () => `01950000-0000-7000-8000-${(sale += 1).toString().padStart(12, '0')}`;
const start = (p: Phone) =>
  startTour(p.engine, { checks: [], openingCash: '5000', odometer: null });
const sellTo = async (p: Phone, code: string, items: Record<string, number>, cash?: string) =>
  sell(p.engine, {
    id: newId(),
    visitId: await visitOf(p, code),
    lines: cart(p, items),
    payment: cash === undefined ? null : { method: 'CASH', handedOver: cash },
  });
const refused = (code: string) => ({ name: 'Refusal', code }) as Partial<Refusal>;
const snapshot = async (p: Phone) =>
  JSON.stringify(await Promise.all(p.db.tables.map((t) => t.toArray())));

describe('a refused sale', () => {
  it.each([
    ['a blocked client', 'C-0156', { 'EAU-MIN-150': 1 }, 'CLIENT_BLOCKED'],
    ['more than the van holds', 'C-0104', { 'CAF-MOU-250': 13 }, 'STOCK_SHORT'],
    ['a client over the limit', 'C-0133', { 'EAU-MIN-150': 10 }, 'CREDIT_LIMIT'],
    ['an empty cart', 'C-0104', {}, 'EMPTY'],
  ])('leaves nothing behind: %s', async (_, code, items: Record<string, number>, expected) => {
    const p = await phone();
    await start(p);
    const before = await snapshot(p);
    await expect(sellTo(p, code, items)).rejects.toMatchObject(refused(expected));
    expect(await snapshot(p)).toBe(before);
  });

  it('happens for an occasional client, a missing authorisation and a read-only account', async () => {
    const occasional = await phone((d) => {
      d.clients = d.clients.map((c) => ({ ...c, isRegular: false }));
    });
    await start(occasional);
    await expect(sellTo(occasional, 'C-0104', { 'EAU-MIN-150': 1 })).rejects.toMatchObject(
      refused('CLIENT_NOT_REGULAR'),
    );
    const noPaper = await phone((d) => {
      d.company.blAuthorization = null;
    });
    await start(noPaper);
    await expect(sellTo(noPaper, 'C-0104', { 'EAU-MIN-150': 1 })).rejects.toMatchObject(
      refused('BL_NOT_AUTHORIZED'),
    );
    const readOnly = await phone();
    await start(readOnly);
    const day = sampleDay();
    day.features.lifecycle = 'READ_ONLY';
    await install(readOnly.engine, asUpdates({ ...day }));
    await expect(sellTo(readOnly, 'C-0104', { 'EAU-MIN-150': 1 })).rejects.toMatchObject(
      refused('READ_ONLY'),
    );
  });
});

it('sells to a client at the limit who pays cash', async () => {
  const p = await phone();
  await start(p);
  const { number } = await sellTo(p, 'C-0133', { 'EAU-MIN-150': 10 }, '3000');
  expect(number).toBe('BL-V03-2027-000001');
});

it('sells once when the driver taps twice', async () => {
  const p = await phone();
  await start(p);
  const input = {
    id: newId(),
    visitId: await visitOf(p, 'C-0104'),
    lines: cart(p, { 'EAU-MIN-150': 2 }),
    payment: null,
  };
  const [a, b] = [await sell(p.engine, input), await sell(p.engine, input)];
  expect(b.number).toBe(a.number);
  expect(await p.db.journal.where('id').equals(input.id).count()).toBe(1);
  expect((await p.db.state.get('device'))?.nodeSeq).toBe('2');
});

it('invoices directly from the van only where the company chose to', async () => {
  const p = await phone((d) => {
    d.company.vanIssueMode = 'DIRECT_FACTURE';
    d.features.flags.enable_van_direct_invoicing = true;
  });
  await start(p);
  expect((await sellTo(p, 'C-0104', { 'EAU-MIN-150': 1 })).number).toBe('FAC-V03-2027-000001');
});

it('gives the bonus pack and takes it out of the van', async () => {
  const p = await phone();
  await start(p);
  await sellTo(p, 'C-0104', { 'BIS-CHO-030': 20 });
  const row = (await p.db.stock.toArray()).find(
    (s) => s.productId === productOf(p, 'BIS-CHO-030').id,
  );
  expect([row?.sold, row?.free]).toEqual(['480.0000', '48.0000']);
});

it('empties the lot that expires first, and never sells an expired one', async () => {
  const milkId = productOf(await phone(), 'LAI-UHT-100').id;
  const lot = (n: number, expiryDate: string, quantity: string) => ({
    lotId: `01940001-0000-7000-8000-00000000090${n.toString()}`,
    lotNumber: `L${n.toString()}`,
    expiryDate,
    quantity,
    packagingQuantity: (Number(quantity) / 12).toFixed(4),
  });
  const p = await phone((d) => {
    if (!d.tour) return;
    const [milk] = d.tour.load.filter((l) => l.productId === milkId);
    if (!milk) return;
    d.tour.load = [
      { ...milk, ...lot(1, '2027-06-30', '24.0000') },
      { ...milk, ...lot(2, '2027-02-28', '12.0000') },
      { ...milk, ...lot(3, '2027-01-02', '12.0000') },
    ];
  });
  await start(p);
  await sellTo(p, 'C-0104', { 'LAI-UHT-100': 2 });
  const lots = Object.fromEntries((await p.db.stock.toArray()).map((s) => [s.lotNumber, s.onHand]));
  expect(lots).toEqual({ L1: '12.0000', L2: '0.0000', L3: '12.0000' });
  await expect(sellTo(p, 'C-0104', { 'LAI-UHT-100': 2 })).rejects.toMatchObject(
    refused('STOCK_SHORT'),
  );
});

describe('money', () => {
  it('credits what is left after the duty when the client pays a part', async () => {
    const p = await phone();
    await start(p);
    const visitId = await visitOf(p, 'C-0133');
    const paid = await collect(p.engine, {
      visitId,
      payment: { method: 'CASH', handedOver: '50000' },
    });
    expect(paid.change).toBe('0.0000');
    const account = await p.db.clientStates.get(p.day.clients[3]?.id ?? '');
    // 50 000 handed over: 49 260.50 on the debt and 739.50 of duty.
    expect(account?.owed).toBe('49239.5000');
    expect((await p.db.state.get('device'))?.cash.balance).toBe('55000.0000');
  });

  it('refuses to spend more than the drawer holds', async () => {
    const p = await phone();
    await start(p);
    const categoryId = p.day.expenseCategories[0]?.id ?? '';
    await expect(
      spend(p.engine, { categoryId, amount: '5000.01', label: 'x' }),
    ).rejects.toMatchObject(refused('CASH_SHORT'));
  });
});

describe('time', () => {
  it('stops selling when the last day was not closed, and starts again after the closing', async () => {
    const p = await phone();
    await start(p);
    await sellTo(p, 'C-0104', { 'EAU-MIN-150': 10 }, '3000');
    p.clock.now = Date.parse('2027-01-05T11:30:00.000Z');
    await expect(sellTo(p, 'C-0118', { 'EAU-MIN-150': 1 })).rejects.toMatchObject(
      refused('DAY_NOT_CLOSED'),
    );
    const { balance } = (await p.db.state.get('device'))?.cash ?? { balance: '0' };
    const whole = D(balance).floor();
    await closeCashDay(p.engine, { counts: { '1': Number(whole.toFixed(0)) }, reason: '' });
    const [day] = (await p.db.outbox.toArray()).slice(-1);
    // Centimes that nobody can pay are not a gap to explain.
    expect(day?.envelope.payload).toMatchObject({
      closing: { difference: D(whole).minus(balance).toString(), differenceReason: null },
    });
    await sellTo(p, 'C-0118', { 'EAU-MIN-150': 1 }, '1000');
    const days = new Set((await p.db.cash.toArray()).map((c) => c.businessDate));
    expect([...days]).toEqual(['2027-01-04', '2027-01-05']);
  });

  it('never goes back, whatever the phone says', async () => {
    const p = await phone();
    await start(p);
    p.clock.now -= 3_600_000;
    await sellTo(p, 'C-0104', { 'EAU-MIN-150': 1 });
    const times = (await p.db.outbox.toArray()).map((o) => o.envelope.createdAt);
    expect(times).toEqual([...times].sort());
    p.clock.now = Date.parse('2027-01-08T08:00:00.000Z');
    await expect(sellTo(p, 'C-0104', { 'EAU-MIN-150': 1 })).rejects.toMatchObject(
      refused('SYNC_REQUIRED'),
    );
  });
});

describe('closing', () => {
  const finish = async (p: Phone, missing: number, reason: string) => {
    const rows = await p.db.stock.toArray();
    return closeTour(p.engine, {
      stock: rows.map((r, i) => ({
        key: r.key,
        counted: i === 0 ? D(r.onHand).minus(missing).toFixed(4) : r.onHand,
      })),
      counts: { '1000': 5 },
      checks: { count: 0, amount: '0' },
      odometer: null,
      reason,
    });
  };

  it('asks for a reason when something is missing, and records the difference', async () => {
    const p = await phone();
    await start(p);
    await expect(finish(p, 6, '')).rejects.toMatchObject(refused('REASON_REQUIRED'));
    expect((await finish(p, 6, 'Casse')).stockIsRight).toBe(false);
    const last = (await p.db.outbox.toArray()).at(-1)?.envelope;
    expect(last?.type).toBe('van.tour_closed.v1');
    const count = JSON.parse(last?.records[0]?.canonicalText ?? '{}') as {
      movements: { quantity: string }[];
    };
    expect(count.movements.map((m) => m.quantity)).toEqual(['-6.0000']);
  });

  it('ends the tour for good', async () => {
    const p = await phone();
    await start(p);
    await finish(p, 0, '');
    await expect(sellTo(p, 'C-0104', { 'EAU-MIN-150': 1 })).rejects.toMatchObject(
      refused('TOUR_CLOSED'),
    );
    await expect(start(p)).rejects.toMatchObject(refused('TOUR_CLOSED'));
  });

  it('keeps the stock of an open tour when the office sends new data', async () => {
    const p = await phone();
    await start(p);
    await sellTo(p, 'C-0118', { 'EAU-MIN-150': 4 });
    const [stock, clients] = [await p.db.stock.toArray(), await p.db.clientStates.toArray()];
    await install(p.engine, asUpdates(sampleDay()));
    expect(await p.db.stock.toArray()).toEqual(stock);
    expect(await p.db.clientStates.toArray()).toEqual(clients);
  });
});

it('wants a reason for a visit without a sale', async () => {
  const p = await phone();
  await start(p);
  const visitId = await visitOf(p, 'C-0104');
  await expect(leave(p.engine, { visitId, outcome: 'NO_SALE' })).rejects.toMatchObject(
    refused('REASON_REQUIRED'),
  );
  const visit = await leave(p.engine, { visitId, outcome: 'NO_SALE', reason: 'Stock suffisant' });
  expect(visit.outcome).toBe('NO_SALE');
});
