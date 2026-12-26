import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountingPreflight } from '../preflight.js';
import { cash, createWorld, purchase, sale, stock, type Company, type World } from './world.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w?.close());

const JANUARY = { from: '2027-01-01', to: '2027-01-31' };
const YEAR = { from: '2027-01-01', to: '2027-12-31' };
const open = (c: Company) =>
  c.ok(api.accountingSetup.open, { body: { yearStartsOn: '2027-01-01' } });
const accountId = async (c: Company, code: string) =>
  (await c.ok(api.glAccounts.list)).items.find((a) => a.code === code)!.id;
const journalId = async (c: Company, code: string) =>
  (await c.ok(api.accountingSetup.get)).journals.find((j) => j.code === code)!.id;
/** Closing balance of every account that has one: debit positive. */
async function closing(c: Company, range = JANUARY) {
  const { rows, balanced } = await c.ok(api.trialBalance.get, { query: range });
  expect(balanced).toBe(true);
  return Object.fromEntries(
    rows
      .filter((r) => !r.isTotal)
      .map((r) => [r.code, r.closingCredit === '0.0000' ? r.closingDebit : `-${r.closingCredit}`]),
  );
}
/** One month of a wholesaler: purchase, sale, cash, transfer and a client who returns goods. */
async function month(c: Company) {
  const client = await c.partner('Épicerie Belcourt');
  const supplier = await c.partner('Cevital');
  const box = await c.treasury('CASHBOX', 'Caisse dépôt');
  const bank = await c.treasury('BANK', 'BNA Alger');
  await c.publish(
    'treasury.transaction.recorded.v1',
    cash(bank, 'OPENING', 'IN', '500000.0000', { date: '2027-01-02' }),
  );
  await c.publish('purchasing.document.validated.v1', purchase(supplier));
  await c.publish(
    'inventory.operation.validated.v1',
    stock('PURCHASE_RECEIPT', '20000.0000', { date: '2027-01-03' }),
  );
  await c.publish('sales.document.validated.v1', sale(client));
  await c.publish('inventory.operation.validated.v1', stock('SALE_ISSUE', '-8000.0000'));
  await c.publish(
    'treasury.transaction.recorded.v1',
    cash(box, 'CUSTOMER_RECEIPT', 'IN', '12019.0000', {
      ...client,
      stampDuty: '119.0000',
      number: 'FAC-2027-000001',
    }),
  );
  await c.publish(
    'sales.document.validated.v1',
    sale(client, {
      date: '2027-01-15',
      documentType: 'AVOIR',
      avoirReason: 'RETURN',
      number: 'AV-1',
      goodsHt: '1000.0000',
      tva: '190.0000',
      ttc: '1190.0000',
      dueDate: null,
    }),
  );
  await c.publish(
    'inventory.operation.validated.v1',
    stock('SALE_RETURN', '800.0000', { date: '2027-01-15' }),
  );
  await c.publish(
    'treasury.transaction.recorded.v1',
    cash(box, 'INTERNAL_TRANSFER', 'OUT', '10000.0000'),
  );
  await c.publish(
    'treasury.transaction.recorded.v1',
    cash(bank, 'INTERNAL_TRANSFER', 'IN', '10000.0000'),
  );
  await c.publish(
    'treasury.transaction.recorded.v1',
    cash(bank, 'SUPPLIER_PAYMENT', 'OUT', '23800.0000', {
      ...supplier,
      mode: 'BANK_TRANSFER',
      date: '2027-01-20',
    }),
  );
  await w.deliver();
  expect(w.problems).toEqual([]);
  return { client, supplier, box, bank };
}

describe('automatic posting', () => {
  let c: Company;
  let m: Awaited<ReturnType<typeof month>>;
  beforeAll(async () => {
    c = await w.company();
    await open(c);
    m = await month(c);
  });

  it('gives a trial balance that matches every ledger', async () => {
    expect(await closing(c)).toEqual({
      '30': '12800.0000',
      '380': '0.0000',
      '401': '0.0000',
      '411': '-1190.0000',
      '44566': '3800.0000',
      '44571': '-1710.0000',
      '44575': '-119.0000',
      '471': '-500000.0000',
      '512001': '486200.0000',
      '531001': '2019.0000',
      '581': '0.0000',
      '600': '7200.0000',
      '700': '-9000.0000',
    });
    const { rows, totals, journals } = await c.ok(api.trialBalance.get, { query: JANUARY });
    expect(totals.debit).toBe(journals.debit);
    for (const row of rows.filter((r) => !r.isTotal)) {
      const ledger = await c.ok(api.accountLedger.get, {
        query: { ...JANUARY, code: row.code, limit: '200' },
      });
      expect([ledger.debit, ledger.credit], row.code).toEqual([row.debit, row.credit]);
      expect(ledger.items.at(-1)!.balance).toBe(ledger.closing);
    }
  });

  it('agrees with the other ledgers in the controls, and says when it cannot compare', async () => {
    Object.assign(w.subLedgers, {
      customers: async () => '-1190.0000',
      stockValue: async () => '12800.0000',
      treasury: async () => [
        { accountId: m.box.id, name: 'Caisse dépôt', balance: '2019.0000' },
        { accountId: m.bank.id, name: 'BNA Alger', balance: '486100.0000' },
      ],
    });
    const { items } = await c.ok(api.accountingControls.get, { query: { asOf: '2027-01-31' } });
    const of = (key: string) =>
      items.filter((i) => i.key === key).map((i) => [i.status, i.difference]);
    expect(of('CUSTOMERS')).toEqual([['OK', '0.0000']]);
    expect(of('STOCK')).toEqual([['OK', '0.0000']]);
    expect(of('SUPPLIERS')).toEqual([['UNAVAILABLE', null]]);
    expect(of('TREASURY')).toEqual([
      ['OK', '0.0000'],
      ['ERROR', '100.0000'],
    ]);
    expect(of('SUSPENSE')).toEqual([['WARNING', '-500000.0000']]);
    expect(of('GOODS_IN_TRANSIT')).toEqual([['OK', '0.0000']]);
    Object.assign(w.subLedgers, {
      customers: undefined,
      stockValue: undefined,
      treasury: undefined,
    });
  });

  it('warns about wages paid as an expense once payroll counts them, and nothing before', async () => {
    const other = await w.company();
    await open(other);
    const bank = await other.treasury('BANK', 'BNA Alger');
    const wages = async () =>
      (await other.ok(api.accountingControls.get, { query: { asOf: '2027-01-31' } })).items.find(
        (i) => i.key === 'WAGES_AS_EXPENSE',
      );
    const pay = (accountCode: string, amount: string) =>
      other.publish(
        'treasury.transaction.recorded.v1',
        cash(bank, 'EXPENSE', 'OUT', amount, {
          expense: { accountCode, ht: amount, tvaDeductible: '0', tvaNonDeductible: '0' },
        }),
      );
    await pay('631', '45000.0000');
    await pay('421', '30000.0000');
    await w.deliver();
    expect(await wages()).toBeUndefined();
    await other.publish('payroll.run.validated.v1', {
      date: '2027-01-31',
      number: null,
      label: 'Paie de janvier',
      year: 2027,
      month: 1,
      gross: '75000.0000',
      irg: '0',
      otherDeductions: '0',
      net: '75000.0000',
      contributions: [],
      earningsByAccount: [{ accountCode: '631', amount: '75000.0000' }],
      otherChargesByAccount: [],
    });
    await w.deliver();
    expect(w.problems).toEqual([]);
    expect(await wages()).toMatchObject({ status: 'WARNING', accounting: '45000.0000' });
  });

  it('posts import costs and the exchange difference of a foreign supplier', async () => {
    const other = await w.company();
    await open(other);
    const supplier = await other.partner('Shenzhen Trading');
    await other.publish(
      'purchasing.document.validated.v1',
      purchase(supplier, {
        goodsHt: '0.0000',
        tvaDeductible: '0.0000',
        charges: [
          { accountCode: '380', ht: '3000.0000' },
          { accountCode: '444', ht: '400.0000' },
        ],
        ttc: '3400.0000',
      }),
    );
    const settled = { date: '2027-01-20', number: 'IMP-1', label: 'INV-7', ...supplier };
    await other.publish('import.exchange.settled.v1', { ...settled, amount: '1500.0000' });
    await other.publish('import.exchange.settled.v1', { ...settled, amount: '-700.0000' });
    await w.deliver();
    expect(w.problems).toEqual([]);
    expect(await closing(other)).toEqual({
      '380': '3000.0000',
      '401': '-4200.0000',
      '444': '400.0000',
      '666': '1500.0000',
      '766': '-700.0000',
    });
  });

  it('proposes the sales to invoice, posts them once accepted and undoes them the day after', async () => {
    const other = await w.company();
    await open(other);
    const client = await other.partner('Épicerie Belcourt');
    const january = (await other.ok(api.accountingPeriods.years)).items[0]!.periods[0]!;
    const params = { id: january.id };
    const delivered = (number: string, date: string, goodsHt: string, tva: string) => ({
      id: january.id,
      number,
      date,
      ...client,
      goodsHt,
      servicesHt: '0.0000',
      tva,
    });
    const FEBRUARY = { from: '2027-02-01', to: '2027-02-28' };
    // The one of 2026 is older than the books.
    w.uninvoiced.push(
      delivered('BL-0', '2026-12-30', '999.0000', '0.0000'),
      delivered('BL-1', '2027-01-30', '1000.0000', '190.0000'),
    );
    try {
      const proposal = await other.ok(api.uninvoicedSales.get, { params });
      expect(proposal).toMatchObject({ state: 'PROPOSED', toPost: '1190.0000', entries: [] });
      expect(proposal.clients).toMatchObject([{ deliveries: [{ number: 'BL-1' }] }]);
      expect(await closing(other)).toEqual({});
      const accept = (toPost: string) => ({ params, body: { toPost } });
      expect(await other.refused(api.uninvoicedSales.accept, accept('1000.0000'))).toBe(
        'resource.version_conflict',
      );
      const accepted = await other.ok(api.uninvoicedSales.accept, accept('1190.0000'));
      expect(accepted).toMatchObject({ state: 'ACCEPTED', toPost: '0.0000' });
      expect(await closing(other)).toEqual({
        '418': '1190.0000',
        '4458': '-190.0000',
        '700': '-1000.0000',
      });
      const later = await closing(other, FEBRUARY);
      expect(Object.values(later).filter((v) => Number(v) !== 0)).toEqual([]);
      expect(await other.refused(api.uninvoicedSales.accept, accept('0.0000'))).toBe(
        'resource.version_conflict',
      );

      // A van comes back with a BL of January: only that one is added.
      w.uninvoiced.push(delivered('BL-V1-1', '2027-01-31', '200.0000', '38.0000'));
      const changed = await other.ok(api.uninvoicedSales.get, { params });
      expect(changed).toMatchObject({ state: 'CHANGED', toPost: '238.0000' });
      const both = await other.ok(api.uninvoicedSales.accept, accept('238.0000'));
      expect(both.entries).toHaveLength(2);
      expect((await closing(other))['418']).toBe('1428.0000');

      // An invoice dated in the month takes them all away again.
      w.uninvoiced.length = 0;
      const none = await other.ok(api.uninvoicedSales.get, { params });
      expect(none).toMatchObject({ state: 'CHANGED', toPost: '-1428.0000' });
      await other.ok(api.uninvoicedSales.accept, accept('-1428.0000'));
      expect(Object.values(await closing(other)).filter((v) => Number(v) !== 0)).toEqual([]);
    } finally {
      w.uninvoiced.length = 0;
    }
  });

  it('proposes nothing before the month is over, and needs the next one open', async () => {
    const other = await w.company();
    await open(other);
    const client = await other.partner('Épicerie Belcourt');
    const [january, february] = (await other.ok(api.accountingPeriods.years)).items[0]!.periods;
    w.uninvoiced.push({
      id: january!.id,
      number: 'BL-1',
      date: '2027-01-30',
      ...client,
      goodsHt: '100.0000',
      servicesHt: '0.0000',
      tva: '0.0000',
    });
    try {
      const view = await other.ok(api.uninvoicedSales.get, { params: { id: february!.id } });
      expect(view.state).toBe('NONE');
      const closed = await other.ok(api.accountingPeriods.close, {
        params: { id: february!.id },
        body: { version: february!.version },
      });
      const accept = { params: { id: january!.id }, body: { toPost: '100.0000' } };
      expect(await other.refused(api.uninvoicedSales.accept, accept)).toBe(
        'accounting.period_closed',
      );
      expect(closed.status).toBe('CLOSED');
      expect(await closing(other)).toEqual({});
    } finally {
      w.uninvoiced.length = 0;
    }
  });

  it('keeps entries in centimes, and tells rounding from a real gap with the stock', async () => {
    const other = await w.company();
    await open(other);
    for (const value of ['20000.0000', '-5802.9080', '-11605.8160']) {
      const type = value.startsWith('-') ? 'SALE_ISSUE' : 'PURCHASE_RECEIPT';
      await other.publish('inventory.operation.validated.v1', stock(type, value));
    }
    await w.deliver();
    expect(w.problems).toEqual([]);
    expect(await closing(other)).toEqual({
      '30': '2591.2700',
      '380': '-20000.0000',
      '600': '17408.7300',
    });
    const control = async (value: string) => {
      Object.assign(w.subLedgers, { stockValue: async () => value });
      const { items } = await other.ok(api.accountingControls.get, {
        query: { asOf: '2027-01-31' },
      });
      Object.assign(w.subLedgers, { stockValue: undefined });
      return items.find((i) => i.key === 'STOCK');
    };
    expect(await control('2591.2760')).toMatchObject({ status: 'OK', difference: '-0.0060' });
    expect(await control('2591.2800')).toMatchObject({ status: 'ERROR' });
    const fraction = {
      journalId: await journalId(other, 'OD'),
      date: '2027-01-10',
      label: 'Fraction',
      lines: [
        { accountId: await accountId(other, '600'), debit: '1.0010' },
        { accountId: await accountId(other, '30'), credit: '1.0010' },
      ],
    };
    expect(await other.refused(api.journalEntries.create, { body: fraction })).toBe(
      'request.invalid',
    );
  });

  it('gives a company the rules that came after its books were opened', async () => {
    const other = await w.company();
    await open(other);
    const all = (await other.ok(api.postingRules.list)).items.length;
    const forget = () =>
      w.t.sql(`DELETE FROM posting_rules WHERE tenant_id = $1 AND event_key LIKE 'TO_INVOICE%'`, [
        other.tenantId,
      ]);
    await forget();
    const client = await other.partner('Épicerie Belcourt');
    const id = (await other.ok(api.accountingPeriods.years)).items[0]!.periods[0]!.id;
    w.uninvoiced.push({
      id,
      number: 'BL-1',
      date: '2027-01-30',
      ...client,
      goodsHt: '100.0000',
      servicesHt: '0.0000',
      tva: '19.0000',
    });
    try {
      const view = await other.ok(api.uninvoicedSales.get, { params: { id } });
      expect(view).toMatchObject({ state: 'PROPOSED', toPost: '119.0000' });
      await other.ok(api.uninvoicedSales.accept, { params: { id }, body: { toPost: '119.0000' } });
    } finally {
      w.uninvoiced.length = 0;
    }
    expect((await other.ok(api.postingRules.list)).items).toHaveLength(all);
  });

  it('numbers each journal by month, without a gap', async () => {
    const { items } = await c.ok(api.journalEntries.list, { query: { limit: '200' } });
    const numbers = items.map((e) => e.number!).sort();
    expect(numbers.filter((n) => n.startsWith('STK'))).toEqual(
      [1, 2, 3].map((n) => `STK-2027-01-00000${n}`),
    );
    expect(numbers.filter((n) => n.startsWith('CAI'))).toHaveLength(2);
    expect(numbers.filter((n) => n.startsWith('BNQ'))).toHaveLength(3);
  });

  it('pages the ledger with the same running balance', async () => {
    const whole = await c.ok(api.accountLedger.get, { query: { ...JANUARY, code: '411' } });
    const first = await c.ok(api.accountLedger.get, {
      query: { ...JANUARY, code: '411', limit: '1' },
    });
    const second = await c.ok(api.accountLedger.get, {
      query: { ...JANUARY, code: '411', limit: '1', cursor: first.nextCursor! },
    });
    expect([...first.items, ...second.items]).toEqual(whole.items.slice(0, 2));
    expect(whole.items.map((i) => i.balance)).toEqual(['11900.0000', '0.0000', '-1190.0000']);
    expect(whole.items[0]!.partner?.name).toBe('Épicerie Belcourt');
  });

  it('lists clients in the auxiliary balance', async () => {
    const { rows, totals } = await c.ok(api.trialBalance.partners, {
      query: { ...JANUARY, code: '411' },
    });
    expect(rows.map((r) => [r.partner?.name, r.closingCredit])).toEqual([
      ['Épicerie Belcourt', '1190.0000'],
    ]);
    expect(totals.debit).toBe('11900.0000');
  });

  it('draws the statements, with the client’s credit among the debts', async () => {
    const [year] = (await c.ok(api.accountingPeriods.years)).items;
    const s = await c.ok(api.financialStatements.get, { query: { yearId: year!.id } });
    const line = (key: string) =>
      [...s.assets, ...s.liabilities, ...s.income].find((l) => l.key === key)!.amount;
    expect(s.difference).toBe('0.0000');
    expect(s.provisional).toBe(true);
    expect(line('L.OTHER_DEBTS')).toBe('501190.0000');
    expect(line('A.CUSTOMERS')).toBe('0.0000');
    expect(line('T.X')).toBe('1800.0000');
    expect(line('L.RESULT')).toBe('1800.0000');
    expect(s.previousAsOf).toBeNull();
  });

  it('matches the invoice with its receipt by their reference', async () => {
    const id = await accountId(c, '411');
    expect(await c.ok(api.lettering.auto, { body: { accountId: id } })).toEqual({
      groups: 1,
      lines: 2,
    });
    const matched = await c.ok(api.lettering.lines, {
      query: { accountId: id, partnerId: m.client.partnerId, view: 'matched' },
    });
    expect(matched.items.map((l) => l.letter)).toEqual(['AA', 'AA']);
    const openLines = await c.ok(api.lettering.lines, {
      query: { accountId: id, partnerId: m.client.partnerId },
    });
    expect(openLines.items.map((l) => l.credit)).toEqual(['1190.0000']);
    // Undone, and done again by hand as a partial match that then grows.
    await c.ok(api.lettering.remove, { params: { id: matched.items[0]!.groupId! } });
    const [invoice, receipt] = matched.items.map((l) => l.id);
    const avoir = openLines.items[0]!.id;
    const body = { lineIds: [invoice!, avoir] };
    expect(await c.refused(api.lettering.create, { body })).toBe('accounting.lettering_unbalanced');
    const partial = await c.ok(api.lettering.create, { body: { ...body, partial: true } });
    expect(partial.balanced).toBe(false);
    const grown = await c.ok(api.lettering.create, {
      body: { lineIds: [invoice!, receipt!], partial: true },
    });
    const left = await c.ok(api.lettering.lines, {
      query: { accountId: id, partnerId: m.client.partnerId },
    });
    expect(left.items.map((l) => [l.letter, l.partial])).toEqual(Array(3).fill([grown.code, true]));
    expect((await c.ok(api.lettering.partners, { query: { accountId: id } })).items).toMatchObject([
      { openLines: 3, balance: '-1190.0000' },
    ]);
  });

  it('writes files that add up', async () => {
    const file = await c.ok(api.accountingExports.get, {
      params: { kind: 'entries' },
      query: YEAR,
    });
    const rows = file.content.trim().split('\r\n');
    expect(rows[0]).toContain('Journal;N° écriture;Date');
    expect(rows.some((r) => r.includes('Épicerie Belcourt') && r.includes('11900,00'))).toBe(true);
    for (const kind of ['ledger', 'trial-balance', 'journal-totals']) {
      const { content } = await c.ok(api.accountingExports.get, { params: { kind }, query: YEAR });
      expect(content.split('\r\n').length).toBeGreaterThan(5);
    }
  });
});

describe('the queue of operations', () => {
  it('keeps everything while accounting is off, and posts it once the books are open', async () => {
    const c = await w.company({ module: false });
    await month(c);
    expect(await c.refused(api.accountingFacts.list)).toBe('resource.not_found');
    w.rights.set(c.tenantId, { module: true, flags: { enable_auto_scf_posting: false } });
    expect((await c.ok(api.accountingSetup.get)).ready).toBe(false);
    expect(await c.refused(api.accountingFacts.post, { body: {} })).toBe(
      'accounting.period_missing',
    );
    await open(c);
    const waiting = await c.ok(api.accountingFacts.list);
    expect(waiting).toMatchObject({ pending: 11, failed: 0 });
    const preview = await c.ok(api.accountingFacts.preview, {
      params: { id: waiting.items[0]!.id },
    });
    expect(preview.lines.map((l) => [l.account.code, l.debit, l.credit])).toEqual([
      ['512', '500000.0000', '0.0000'],
      ['471', '0.0000', '500000.0000'],
    ]);
    expect(await c.ok(api.accountingFacts.post, { body: {} })).toEqual({
      posted: 11,
      failed: 0,
      remaining: 0,
    });
    expect((await closing(c))['512001']).toBe('486200.0000');
  });

  it('sets aside what cannot be posted, says why, and posts it after the correction', async () => {
    const c = await w.company();
    await open(c);
    const supplier = await c.partner('Transport Rapide');
    await c.publish(
      'purchasing.document.validated.v1',
      purchase(supplier, {
        goodsHt: '0.0000',
        charges: [{ accountCode: '6249', ht: '20000.0000' }],
      }),
    );
    await c.publish('purchasing.document.validated.v1', purchase(supplier, { ttc: '1.0000' }));
    await w.deliver();
    expect(w.problems).toEqual([]);
    const { items, failed } = await c.ok(api.accountingFacts.list, { query: { view: 'failed' } });
    expect(failed).toBe(2);
    expect(items.map((f) => f.problem)).toEqual([
      { code: 'accounting.account_not_usable', params: { code: '6249' } },
      { code: 'accounting.source_unbalanced', params: { total: '1.0000', expected: '23800.0000' } },
    ]);
    const parent = await c.ok(api.glAccounts.create, {
      body: { code: '6249', nameFr: 'Fret camions' },
    });
    expect(parent).toMatchObject({ type: 'EXPENSE', isPostable: true });
    const ids = items.map((f) => f.id);
    expect(await c.ok(api.accountingFacts.post, { body: { ids } })).toEqual({
      posted: 1,
      failed: 1,
      remaining: 0,
    });
    const skipped = await c.ok(api.accountingFacts.skip, {
      params: { id: ids[1]! },
      body: { reason: 'Saisie en double' },
    });
    expect(skipped.status).toBe('SKIPPED');
    expect(
      await c.refused(api.accountingFacts.skip, {
        params: { id: ids[0]! },
        body: { reason: 'Encore une fois' },
      }),
    ).toBe('resource.version_conflict');
  });

  it('does not keep a transfer between depots', async () => {
    const c = await w.company();
    await c.publish('inventory.operation.validated.v1', stock('TRANSFER_OUT', '-100.0000'));
    await w.deliver();
    expect((await c.ok(api.accountingFacts.list)).items).toEqual([]);
  });

  it('follows a rule the company changed', async () => {
    const c = await w.company();
    await open(c);
    const rules = (await c.ok(api.postingRules.list)).items;
    const goods = rules.find((r) => r.source === 'SALES_DOCUMENT' && r.eventKey === 'GOODS')!;
    const own = await c.ok(api.glAccounts.create, {
      body: { code: '7001', nameFr: 'Ventes gros' },
    });
    const body = { version: goods.version, creditAccountId: own.id };
    await c.ok(api.postingRules.update, { params: { id: goods.id }, body });
    expect(await c.refused(api.postingRules.update, { params: { id: goods.id }, body })).toBe(
      'resource.version_conflict',
    );
    await c.publish('sales.document.validated.v1', sale(await c.partner('Client Un')));
    await w.deliver();
    expect((await closing(c))['7001']).toBe('-10000.0000');
    expect(
      await c.refused(api.glAccounts.update, {
        params: { id: own.id },
        body: { version: 1, archived: true },
      }),
    ).toBe('accounting.account_in_use');
  });

  it('numbers without gaps when two people post at once', async () => {
    const c = await w.company({ flags: { enable_auto_scf_posting: false } });
    await open(c);
    const client = await c.partner('Client Parallèle');
    for (let i = 0; i < 24; i += 1) {
      await c.publish('sales.document.validated.v1', sale(client, { number: `F${i}` }));
    }
    await w.deliver();
    const { items } = await c.ok(api.accountingFacts.list);
    const parts = [0, 1, 2, 3].map((n) => items.slice(n * 6, n * 6 + 6).map((f) => f.id));
    const done = await Promise.all(
      parts.map((ids) => c.ok(api.accountingFacts.post, { body: { ids } })),
    );
    expect(done.map((d) => d.posted)).toEqual([6, 6, 6, 6]);
    const entries = (await c.ok(api.journalEntries.list, { query: { limit: '200' } })).items;
    expect(entries.map((e) => e.number).sort()).toEqual(
      Array.from({ length: 24 }, (_, i) => `VTE-2027-01-${String(i + 1).padStart(6, '0')}`),
    );
  });
});

describe('entries typed by the accountant', () => {
  let c: Company;
  const od = async (debit: string, credit: string, date = '2027-01-31') => ({
    journalId: await journalId(c, 'OD'),
    date,
    label: 'Loyer de janvier',
    lines: [
      { accountId: await accountId(c, '613'), debit },
      { accountId: await accountId(c, '467'), credit },
    ],
  });
  beforeAll(async () => {
    c = await w.company();
    await open(c);
  });

  it('are drafts first, posted when they balance, then never change', async () => {
    const draft = await c.ok(api.journalEntries.create, { body: await od('100.0000', '90.0000') });
    const params = { id: draft.id };
    expect(draft).toMatchObject({ status: 'DRAFT', number: null });
    expect(await c.refused(api.journalEntries.post, { params, body: { version: 1 } })).toBe(
      'accounting.unbalanced',
    );
    const fixed = await c.ok(api.journalEntries.update, {
      params,
      body: { version: 1, ...(await od('100.0000', '100.0000')) },
    });
    expect(await c.refused(api.journalEntries.post, { params, body: { version: 1 } })).toBe(
      'resource.version_conflict',
    );
    const posted = await c.ok(api.journalEntries.post, {
      params,
      body: { version: fixed.version },
    });
    expect(posted).toMatchObject({
      status: 'POSTED',
      number: 'OD-2027-01-000001',
      total: '100.0000',
    });
    expect(
      await c.refused(api.journalEntries.update, {
        params,
        body: { version: posted.version, ...(await od('1.0000', '1.0000')) },
      }),
    ).toBe('accounting.entry_posted');
    expect(await c.refused(api.journalEntries.remove, { params })).toBe('accounting.entry_posted');
    await expect(
      w.t.sql('DELETE FROM journal_entries WHERE id = $1', [draft.id]),
    ).rejects.toThrow();
    await expect(
      w.t.sql('UPDATE journal_entry_lines SET debit = 5 WHERE entry_id = $1 AND line_no = 1', [
        draft.id,
      ]),
    ).rejects.toThrow();

    const reversal = await c.ok(api.journalEntries.reverse, {
      params,
      body: { date: '2027-01-31', reason: 'Mauvais compte' },
    });
    expect(reversal.reverses).toEqual({ id: draft.id, number: 'OD-2027-01-000001' });
    expect(reversal.lines.map((l) => [l.account.code, l.credit])).toEqual([
      ['613', '100.0000'],
      ['467', '0.0000'],
    ]);
    expect(
      await c.refused(api.journalEntries.reverse, {
        params,
        body: { date: '2027-01-31', reason: 'Encore une' },
      }),
    ).toBe('accounting.not_reversible');
    expect((await closing(c))['613']).toBe('0.0000');
  });

  it('refuse a heading, a client account without client, and a closed month', async () => {
    const lines = async (code: string) => ({
      ...(await od('1.0000', '1.0000')),
      lines: [
        { accountId: await accountId(c, code), debit: '1.0000' },
        { accountId: await accountId(c, '467'), credit: '1.0000' },
      ],
    });
    expect(await c.refused(api.journalEntries.create, { body: await lines('61') })).toBe(
      'accounting.account_not_usable',
    );
    expect(await c.refused(api.journalEntries.create, { body: await lines('411') })).toBe(
      'accounting.partner_required',
    );
    expect(
      await c.refused(api.journalEntries.create, {
        body: await od('1.0000', '1.0000', '2031-01-01'),
      }),
    ).toBe('accounting.period_missing');
  });

  it('can be thrown away while a draft', async () => {
    const draft = await c.ok(api.journalEntries.create, { body: await od('5.0000', '5.0000') });
    await c.ok(api.journalEntries.remove, { params: { id: draft.id } });
    expect(await c.refused(api.journalEntries.get, { params: { id: draft.id } })).toBe(
      'resource.not_found',
    );
  });
});

describe('periods and years', () => {
  it('close, lock in order, enter the chain, and open the next year with its balances', async () => {
    const c = await w.company();
    await open(c);
    const { client } = await month(c);
    const id411 = await accountId(c, '411');
    await c.ok(api.lettering.auto, { body: { accountId: id411 } });
    const periods = async () =>
      (await c.ok(api.accountingPeriods.years)).items.find((y) => y.label === '2027')!;
    const at = async (n: number) => (await periods()).periods[n - 1]!;
    const step = async (n: number) => {
      const p = await at(n);
      return { params: { id: p.id }, body: { version: p.version } };
    };

    expect(await c.refused(api.accountingPeriods.lock, await step(2))).toBe(
      'accounting.earlier_period_open',
    );
    expect((await c.ok(api.accountingPeriods.close, await step(1))).status).toBe('CLOSED');
    // A document of January that arrives now goes to February and keeps its date.
    await c.publish(
      'sales.document.validated.v1',
      sale(client, { number: 'FAC-LATE', date: '2027-01-30' }),
    );
    await w.deliver();
    const [late] = (await c.ok(api.journalEntries.list, { query: { q: 'FAC-LATE' } })).items;
    expect(late).toMatchObject({
      date: '2027-02-01',
      documentDate: '2027-01-30',
      number: 'VTE-2027-02-000001',
    });
    expect((await c.ok(api.accountingPeriods.reopen, await step(1))).status).toBe('OPEN');

    const locked = await c.ok(api.accountingPeriods.lock, await step(1));
    expect(locked).toMatchObject({ status: 'LOCKED', lockedBy: 'Tenant Owner' });
    const [link] = await w.t.sql<{ record_hash: string; canonical_text: string }>(
      `SELECT record_hash, canonical_text FROM isca_chain_entries WHERE record_id = $1`,
      [locked.id],
    );
    expect(link!.record_hash).toBe(locked.recordHash);
    expect(JSON.parse(link!.canonical_text).journals).toHaveLength(5);
    expect(await c.refused(api.accountingPeriods.reopen, await step(1))).toBe(
      'accounting.period_locked',
    );

    const year = await periods();
    const closeYear = { params: { id: year.id }, body: { version: year.version } };
    expect(await c.refused(api.accountingPeriods.closeYear, closeYear)).toBe(
      'accounting.earlier_period_open',
    );
    for (let n = 2; n <= 12; n += 1) await c.ok(api.accountingPeriods.lock, await step(n));

    // The invoice of the first days of 2028 comes before the closing: the balance is provisional.
    w.setNow('2028-01-10T09:00:00Z');
    await c.publish(
      'sales.document.validated.v1',
      sale(client, { number: 'FAC-2028', date: '2028-01-05' }),
    );
    await w.deliver();
    const NEXT = { from: '2028-01-01', to: '2028-01-31' };
    const provisional = await closing(c, NEXT);
    const before = await closing(c, YEAR);

    const { result, openingEntryId } = await c.ok(api.accountingPeriods.closeYear, closeYear);
    expect(result).toBe('11800.0000');
    expect(await closing(c, NEXT)).toEqual(provisional);
    expect(provisional['120']).toBe('-11800.0000');
    expect(provisional['600']).toBeUndefined();
    expect(provisional['531001']).toBe(before['531001']);

    // Clients come line by line, without what was already matched.
    const opening = await c.ok(api.journalEntries.get, { params: { id: openingEntryId! } });
    expect(opening).toMatchObject({ journalCode: 'AN', source: 'OPENING', date: '2028-01-01' });
    expect(
      opening.lines.filter((l) => l.account.code === '411').map((l) => [l.debit, l.credit]),
    ).toEqual([
      ['0.0000', '1190.0000'],
      ['11900.0000', '0.0000'],
    ]);
    const statements = await c.ok(api.financialStatements.get, {
      query: { yearId: (await c.ok(api.accountingPeriods.years)).items[0]!.id },
    });
    expect(statements.difference).toBe('0.0000');
    expect(statements.assets.at(-1)!.previous).toBe(
      (await c.ok(api.financialStatements.get, { query: { yearId: year.id } })).assets.at(-1)!
        .amount,
    );
    expect(await c.refused(api.accountingPeriods.closeYear, closeYear)).toBe(
      'accounting.period_locked',
    );
    w.setNow('2027-01-31T09:00:00Z');
  });

  it('will not close a month that still has something waiting', async () => {
    const c = await w.company({ flags: { enable_auto_scf_posting: false } });
    await open(c);
    await c.publish('inventory.operation.validated.v1', stock('OPENING', '10.0000'));
    await w.deliver();
    const [year] = (await c.ok(api.accountingPeriods.years)).items;
    const [january] = year!.periods;
    expect(january!.waiting).toBe(1);
    const step = { params: { id: january!.id }, body: { version: 1 } };
    expect(await c.refused(api.accountingPeriods.close, step)).toBe('accounting.period_not_ready');
    expect(await c.refused(api.accountingPeriods.lock, step)).toBe('accounting.period_not_ready');
  });

  it('warns before the module is switched off', async () => {
    const c = await w.company();
    const { tenantId } = c;
    const check = () =>
      w.db.withPlatform(async (tx) => {
        await w.db.setTenant(tx, tenantId);
        return accountingPreflight.run(tx, tenantId);
      });
    await open(c);
    expect(await check()).toEqual({ blockers: [], warnings: [] });
    await c.publish('inventory.operation.validated.v1', stock('OPENING', '10.0000'));
    await w.deliver();
    expect(await check()).toEqual({
      blockers: [],
      warnings: [{ code: 'preflight.scf_accounting.open_period', count: 1 }],
    });
  });
});

describe('access', () => {
  it('does not exist when the module is off', async () => {
    const c = await w.company({ module: false });
    for (const group of [
      api.accountingSetup,
      api.glAccounts,
      api.journalEntries,
      api.accountingFacts,
      api.accountLedger,
      api.trialBalance,
      api.lettering,
      api.accountingPeriods,
      api.accountingControls,
      api.financialStatements,
      api.accountingExports,
      api.accountantPortal,
    ]) {
      for (const e of Object.values(group)) {
        const params = { id: c.dossierId, kind: 'entries' };
        expect(
          (
            await w.call(
              e,
              { params, body: e.method === 'GET' || e.method === 'DELETE' ? undefined : {} },
              c.cookie,
            )
          ).status,
          e.id,
        ).toBe(404);
      }
    }
  });

  it('shows the portal only when it is on, and only the companies of that accountant', async () => {
    const c = await w.company();
    await open(c);
    await month(c);
    const other = await w.company();
    const external = w.signIn(
      c,
      ['accounting.portal.read', 'accounting.entry.read'],
      [c.dossierId],
    );
    const { body } = await w.call(api.accountantPortal.get, {}, external);
    expect(body).toMatchObject({
      companies: [
        {
          dossierId: c.dossierId,
          ready: true,
          yearLabel: '2027',
          sales: '9000.0000',
          result: '1800.0000',
          waiting: 0,
        },
      ],
    });
    expect((body as { companies: unknown[] }).companies).toHaveLength(1);
    expect((await w.call(api.journalEntries.create, { body: {} }, external)).status).toBe(403);
    expect(
      (await w.call(api.accountantPortal.get, {}, w.signIn(other, ['accounting.entry.read'])))
        .status,
    ).toBe(403);
    w.rights.set(c.tenantId, { module: true, flags: { enable_accountant_portal: false } });
    expect((await w.call(api.accountantPortal.get, {}, external)).status).toBe(404);
  });

  it('keeps companies apart', async () => {
    const [a, b] = [await w.company(), await w.company()];
    await open(a);
    await open(b);
    await month(a);
    expect((await b.ok(api.trialBalance.get, { query: JANUARY })).rows).toEqual([]);
    const [entry] = (await a.ok(api.journalEntries.list)).items;
    expect(await b.refused(api.journalEntries.get, { params: { id: entry!.id } })).toBe(
      'resource.not_found',
    );
  });
});
