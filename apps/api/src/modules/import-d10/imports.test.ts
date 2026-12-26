import { api, EVENTS } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goods, warehouse } from '../../testing/goods.js';
import { createWorld, ok, type Answer, type Customer, type World } from '../../testing/world.js';
import { packagingDeposits } from '../inventory/index.js';
import { createPartners, type Partners } from '../partners/index.js';
import { createPurchasing, supplierSettlements } from '../purchasing/index.js';
import { createImportD10, importPreflight } from './index.js';

let w: World;
const partners: Partners = createPartners({ SUPPLIER: supplierSettlements });
beforeAll(async () => {
  w = await createWorld(({ deps, fiscal, inventory }) => {
    const purchasing = createPurchasing({
      ...deps,
      fiscal,
      inventory,
      partners,
      deposits: packagingDeposits,
    });
    const { purchases } = purchasing;
    return [
      purchasing.module,
      createImportD10({ ...deps, fiscal, inventory, partners, purchases }),
    ];
  });
});
afterAll(() => w?.close());

type Body = Record<string, unknown>;

/** An importer with two products bought by the carton of 24, in euros. */
async function importer() {
  const c = await w.customer();
  const depot = await warehouse(w, c);
  const packagings = (grossWeightKg: string) => [
    { level: 'BASE', nameFr: 'Pièce', containsQuantity: '1' },
    { level: 'CARTON', nameFr: 'Carton', containsQuantity: '24', grossWeightKg },
  ];
  const tea = await goods(c, { sku: 'THE', packagings: packagings('10'), hsCode: '0902.10' });
  const oil = await goods(c, { sku: 'HUILE', packagings: packagings('30') });
  const supplier = async (legalName: string, more: Body = {}) =>
    ok(await c.call(api.suppliers.create, { body: { legalName, ...more } })).id;
  const maker = await supplier('Tee Handel GmbH');
  const customs = await supplier('Recette des douanes Alger-Port');
  const agent = await supplier('SARL Transit Express', {
    nif: '000016001234567',
    address: 'Bab Ezzouar',
  });
  const cartonOf = (product: typeof tea) =>
    product.packagings.find((row) => row.level === 'CARTON')?.id ?? '';
  const line = (product: typeof tea, quantity: string, unitPriceForeign: string, more = {}) => ({
    productId: product.id,
    packagingId: cartonOf(product),
    quantity,
    unitPriceForeign,
    ...more,
  });
  type File = ReturnType<typeof ok<Awaited<ReturnType<typeof open>>>>;
  async function open(more: Body = {}) {
    return ok(
      await c.call(api.importFiles.create, {
        body: { supplierId: maker, incoterm: 'CFR', currencyCode: 'EUR', ...more },
      }),
    );
  }
  let invoices = 0;
  /** 100 cartons of tea at 24 and 50 of oil at 48: 4 800 EUR, 698 400 DA, 1 000 and 1 500 kg. */
  const invoice = (more: Body = {}) => ({
    number: `RE-${++invoices}`,
    invoiceDate: '2026-05-20',
    exchangeRate: '145.5',
    lines: [line(tea, '100', '24'), line(oil, '50', '48')],
    ...more,
  });
  const act = <T>(
    endpoint: (typeof api.importFiles)[keyof typeof api.importFiles],
    file: { id: string; version: number },
    body: Body = {},
    partId = '',
  ) =>
    c.call(endpoint, {
      params: { id: file.id, partId },
      body: { version: file.version, ...body },
    }) as Promise<Answer<T>>;
  const step = async (...args: Parameters<typeof act>) => ok(await act<File>(...args));
  /** The declaration of the goods above, valued by customs at 146. */
  const declaration = (more: Body = {}) => ({
    kind: 'CUSTOMS',
    partnerId: customs,
    number: 'D10-4471',
    documentDate: '2026-06-10',
    charges: [
      { kind: 'CUSTOMS_DUTY', label: 'Droits de douane', amount: '105120' },
      { kind: 'CUSTOMS_OTHER', label: 'Contribution de solidarité', amount: '21024' },
      { kind: 'INCOME_TAX_ADVANCE', label: 'Précompte', amount: '19654' },
    ],
    taxes: [{ tvaCode: 'TVA19', baseHt: '826944', tvaAmount: '157119.36' }],
    ...more,
  });
  const stock = async (sku: string) => {
    const [row] = ok(await c.call(api.stock.levels, { query: { q: sku } })).items;
    return { onHand: row?.onHand, pmp: row?.pmp, value: row?.stockValue };
  };
  const owed = async (id: string) =>
    ok(await c.call(api.suppliers.get, { params: { id } })).balance;
  return {
    ...{ c, depot, tea, oil, maker, customs, agent, line },
    ...{ open, invoice, act, step, declaration, stock, owed },
  };
}
type Importer = Awaited<ReturnType<typeof importer>>;

/** With its invoice, its declaration posted, and transport by weight still estimated. */
async function ready(s: Importer) {
  let file = await s.step(api.importFiles.addInvoice, await s.open(), s.invoice());
  file = await s.step(api.importFiles.addCharges, file, s.declaration());
  file = await s.step(api.importFiles.postCharges, file, {}, file.chargeDocuments[0]?.id);
  return s.step(api.importFiles.addCharges, file, {
    kind: 'SUPPLIER',
    charges: [
      {
        kind: 'TRANSIT',
        label: 'Transit',
        amount: '25000',
        tvaCode: 'TVA19',
        allocationKey: 'WEIGHT',
      },
    ],
  });
}
const events = async (c: Customer, type: 'purchasing.document.validated.v1') =>
  (
    await w.t.sql<{ payload: unknown }>(
      'SELECT payload FROM outbox_events WHERE tenant_id = $1 AND event_type = $2 ORDER BY id',
      [c.tenantId, type],
    )
  ).map((row) => EVENTS[type].parse(row.payload));

describe('an import file', () => {
  it('spreads duties by value and transport by weight, and feeds the average cost', async () => {
    const s = await importer();
    const file = await ready(s);
    expect(file).toMatchObject({
      number: 'IMP-2026-0001',
      status: 'OPEN',
      goodsForeign: '4800.0000',
      goodsDzd: '698400.0000',
      // Duties, solidarity contribution and transit. Neither the advance nor the TVA.
      chargesDzd: '151144.0000',
      landedDzd: '849544.0000',
      estimateCount: 1,
      toCarry: '0.0000',
    });
    // Half of the duties each, 10 of 25 parts of the transit for tea.
    expect(file.invoices[0]?.lines).toMatchObject([
      {
        hsCode: '0902.10',
        weightKg: '1000.0000',
        amountDzd: '349200.0000',
        chargesDzd: '73072.0000',
        landedUnitCost: '175.9467',
        coefficient: '1.2093',
      },
      { weightKg: '1500.0000', chargesDzd: '78072.0000', landedUnitCost: '356.0600' },
    ]);
    expect(await s.owed(s.customs)).toBe('302917.3600');

    const received = await s.step(api.importFiles.receive, file);
    expect(received).toMatchObject({
      status: 'RECEIVED',
      receivedOn: '2026-06-15',
      arrivedOn: '2026-06-15',
      toCarry: '0.0000',
      needsCarrying: false,
      invoices: [{ purchaseNumber: expect.any(String), payment: { remaining: '698400.0000' } }],
    });
    expect(await s.stock('THE')).toEqual({
      onHand: '2400.0000',
      pmp: '175.9467',
      value: '422272.0800',
    });
    expect((await s.stock('HUILE')).pmp).toBe('356.0600');
    expect(await s.owed(s.maker)).toBe('698400.0000');
    // Goods and charges meet in accounting through the same account.
    expect(await events(s.c, 'purchasing.document.validated.v1')).toMatchObject([
      {
        goodsHt: '0.0000',
        charges: [
          { accountCode: '380', ht: '105120.0000' },
          { accountCode: '380', ht: '21024.0000' },
          { accountCode: '444', ht: '19654.0000' },
        ],
        tvaDeductible: '157119.3600',
      },
      { goodsHt: '698400.0000', charges: [], ttc: '698400.0000' },
    ]);
    const [tax] = await w.t.sql(
      `SELECT source, document_number, tax_amount::text AS amount, is_deductible
         FROM tax_entries WHERE tenant_id = $1`,
      [s.c.tenantId],
    );
    expect(tax).toMatchObject({
      source: 'IMPORT_CHARGE',
      document_number: 'D10-4471',
      amount: '157119.3600',
      is_deductible: true,
    });
  });

  it('owes customs without anybody choosing them, and always the same creditor', async () => {
    const s = await importer();
    const creditors = [];
    for (const number of ['D10-1', 'D10-2']) {
      let file = await s.step(api.importFiles.addInvoice, await s.open(), s.invoice());
      file = await s.step(
        api.importFiles.addCharges,
        file,
        s.declaration({ partnerId: null, number }),
      );
      const paper = file.chargeDocuments[0]?.id;
      file = await s.step(api.importFiles.postCharges, file, {}, paper);
      expect(file.chargeDocuments[0]).toMatchObject({
        status: 'POSTED',
        partnerName: 'Douanes algériennes',
      });
      creditors.push(file.chargeDocuments[0]?.partnerId ?? '');
    }
    expect(new Set(creditors).size).toBe(1);
    // Twice the duties, the contribution, the advance and the TVA of the receipt.
    expect(await s.owed(creditors[0] ?? '')).toBe('605834.7200');
  });

  it('carries a late charge to the stock left, and the rest to the goods already sold', async () => {
    const s = await importer();
    let file = await s.step(api.importFiles.receive, await ready(s));
    // A quarter of the oil leaves before the invoice of the agent.
    ok(
      await s.c.call(api.stockOperations.create, {
        body: {
          type: 'LOSS',
          warehouseId: s.depot,
          reason: 'Casse',
          lines: [{ productId: s.oil.id, packagingId: s.oil.packagings[0]?.id, quantity: '300' }],
        },
      }),
    );
    const estimate = file.chargeDocuments[1]?.id;
    const paper = {
      kind: 'SUPPLIER',
      partnerId: s.agent,
      number: 'T-88',
      documentDate: '2026-06-14',
      charges: [
        {
          kind: 'TRANSIT',
          label: 'Transit',
          amount: '35000',
          tvaCode: 'TVA19',
          allocationKey: 'WEIGHT',
        },
      ],
    };
    file = await s.step(api.importFiles.updateCharges, file, paper, estimate);
    // 10 000 more, less the 0,08 that rounding the unit cost of tea had put in stock.
    expect(file).toMatchObject({ toCarry: '9999.9200', needsCarrying: true });
    expect(await s.act(api.importFiles.close, file)).toMatchObject({
      status: 409,
      code: 'imports.estimates_left',
    });
    file = await s.step(api.importFiles.postCharges, file, {}, estimate);
    expect(await s.act(api.importFiles.close, file)).toMatchObject({
      code: 'imports.cost_not_carried',
    });
    file = await s.step(api.importFiles.carryCost, file);
    // 4 000 for tea, all of it here. 6 000 for oil, a quarter of it gone.
    expect(file).toMatchObject({
      status: 'COSTED',
      needsCarrying: false,
      costings: [{ soldPart: '0.0000' }, { stockPart: '8499.9200', soldPart: '1500.0000' }],
    });
    expect((await s.stock('HUILE')).pmp).toBe('361.0600');
    expect(await s.act(api.importFiles.carryCost, file)).toMatchObject({
      code: 'imports.nothing_to_carry',
    });

    const closed = await s.step(api.importFiles.close, file);
    expect(await s.act(api.importFiles.addCharges, closed, paper)).toMatchObject({
      code: 'imports.file_locked',
    });
    const again = await s.step(api.importFiles.reopen, closed, { reason: 'Surestaries reçues' });
    expect(again.status).toBe('COSTED');

    const { items } = ok(await s.c.call(api.landedCosts.list, { query: { limit: '1' } }));
    expect(items).toMatchObject([
      { sku: 'HUILE', landedUnitCost: '361.0600', unitPriceForeign: '2.0000' },
    ]);
    const all = [];
    let cursor: string | null = null;
    do {
      const page: { items: { sku: string }[]; nextCursor: string | null } = ok(
        await s.c.call(api.landedCosts.list, {
          query: { limit: '1', ...(cursor ? { cursor } : {}) },
        }),
      );
      all.push(...page.items.map((item) => item.sku));
      cursor = page.nextCursor;
    } while (cursor);
    expect(all).toEqual(['HUILE', 'THE']);
  });

  it('never takes a customs receipt, posted or cancelled, for changed accounts', async () => {
    const s = await importer();
    const check = async () =>
      ok(await s.c.call(api.integrity.verify)).reports.flatMap((r) => r.findings);
    const file = await ready(s);
    expect(await check()).toEqual([]);
    const [receipt] = file.chargeDocuments;
    await s.step(api.importFiles.cancelCharges, file, { reason: 'Taux faux' }, receipt?.id);
    expect(await check()).toEqual([]);

    await w.t.sql(`BEGIN; SET LOCAL session_replication_role = replica;
      UPDATE purchase_document_lines SET line_ht = line_ht + 1 WHERE document_id IN
        (SELECT purchase_document_id FROM import_charge_documents WHERE id = '${receipt?.id}')
        AND line_no = 1; COMMIT`);
    expect((await check()).map((f) => f.code)).toContain('TOTALS_MISMATCH');
  });

  it('undoes a paper posted wrongly, and lets the same number be entered again', async () => {
    const s = await importer();
    let file = await s.step(api.importFiles.addInvoice, await s.open(), s.invoice());
    file = await s.step(api.importFiles.addCharges, file, s.declaration());
    const [first] = file.chargeDocuments;
    file = await s.step(api.importFiles.postCharges, file, {}, first?.id);
    expect(await s.act(api.importFiles.cancel, file, { reason: 'Erreur' })).toMatchObject({
      code: 'imports.has_posted_charges',
    });
    file = await s.step(api.importFiles.cancelCharges, file, { reason: 'Taux faux' }, first?.id);
    expect(file).toMatchObject({
      chargesDzd: '0.0000',
      chargeDocuments: [{ status: 'CANCELLED' }],
    });
    expect(await s.owed(s.customs)).toBe('0.0000');
    const [sum] = await w.t.sql<{ total: string }>(
      'SELECT sum(tax_amount)::text AS total FROM tax_entries WHERE tenant_id = $1',
      [s.c.tenantId],
    );
    expect(sum?.total).toBe('0.0000');
    file = await s.step(api.importFiles.addCharges, file, s.declaration());
    file = await s.step(api.importFiles.postCharges, file, {}, file.chargeDocuments[1]?.id);
    expect(await s.owed(s.customs)).toBe('302917.3600');
    const twin = await s.step(api.importFiles.addCharges, file, s.declaration());
    expect(
      await s.act(api.importFiles.postCharges, twin, {}, twin.chargeDocuments[2]?.id),
    ).toMatchObject({ code: 'purchasing.duplicate_supplier_number' });
  });

  it('settles what the bank paid below and above the recorded rate', async () => {
    const s = await importer();
    let file = await s.step(api.importFiles.addInvoice, await s.open(), s.invoice());
    file = await s.step(api.importFiles.addInvoice, file, s.invoice());
    file = await s.step(api.importFiles.receive, file);
    const settle = (index: number, amount: string) =>
      s.act<typeof file>(
        api.importFiles.settleExchange,
        file,
        { amount },
        file.invoices[index]?.id,
      );
    expect(await settle(0, '-698400')).toMatchObject({ code: 'imports.no_exchange_difference' });
    const pay = (amount: string, index: number, settled: string) =>
      s.c.validate(async (tx, v) => {
        const account = { partnerId: s.maker, side: 'SUPPLIER' as const };
        const { entryId } = await partners.ledger.post(tx, v, {
          ...account,
          kind: 'PAYMENT',
          amount: `-${amount}`,
          date: v.fiscalDate,
          dueDate: null,
          reference: null,
          label: null,
        });
        const documentIds = [file.invoices[index]?.purchaseDocumentId ?? ''];
        const [debt] = await partners.ledger.openItems(tx, v, { ...account, documentIds });
        await partners.ledger.allocate(tx, v, {
          creditEntryId: entryId,
          date: v.fiscalDate,
          to: [{ debitEntryId: debt?.entryId ?? '', amount: settled }],
        });
      });
    // Paid at 145, then at 146: 2 400 DA less, 2 400 DA more.
    await pay('696000', 0, '696000');
    file = ok(await settle(0, '-2400'));
    expect(file.invoices[0]?.payment).toMatchObject({
      remaining: '0.0000',
      exchangeDifference: '-2400.0000',
    });
    await pay('700800', 1, '698400');
    file = ok(await settle(1, '2400'));
    expect(file.invoices[1]?.payment).toEqual({
      remaining: '0.0000',
      unallocated: '0.0000',
      exchangeDifference: '2400.0000',
    });
    expect(await s.owed(s.maker)).toBe('0.0000');
    const settled = await w.t.sql<{ payload: { amount: string } }>(
      `SELECT payload FROM outbox_events
        WHERE tenant_id = $1 AND event_type = 'import.exchange.settled.v1' ORDER BY id`,
      [s.c.tenantId],
    );
    expect(
      settled.map((row) => EVENTS['import.exchange.settled.v1'].parse(row.payload).amount),
    ).toEqual(['-2400.0000', '2400.0000']);
    // The landed cost never follows the bank.
    expect(file).toMatchObject({ needsCarrying: false, landedDzd: '1396800.0000' });
  });
});

describe('what is refused', () => {
  it('goods without the weight a charge needs, TVA that does not add up, papers without a number', async () => {
    const s = await importer();
    const plain = await goods(s.c, { sku: 'NU' });
    const body = s.invoice({
      lines: [
        s.line(s.tea, '1', '24'),
        { productId: plain.id, quantity: '24', unitPriceForeign: '1' },
      ],
    });
    let file = await s.step(api.importFiles.addInvoice, await s.open(), body);
    file = await s.step(api.importFiles.addCharges, file, {
      kind: 'SUPPLIER',
      currencyCode: 'EUR',
      exchangeRate: '146',
      charges: [{ kind: 'FREIGHT', label: 'Fret', amount: '10', allocationKey: 'WEIGHT' }],
    });
    expect(file).toMatchObject({
      chargesDzd: '1460.0000',
      missingMeasures: [{ measure: 'WEIGHT' }],
      invoices: [{ lines: [{ landedDzd: null }, { landedDzd: null }] }],
    });
    expect(await s.act(api.importFiles.receive, file)).toMatchObject({
      code: 'imports.measure_missing',
      problem: { params: { lines: `${body.number}/2` } },
    });
    expect(
      await s.act(api.importFiles.postCharges, file, {}, file.chargeDocuments[0]?.id),
    ).toMatchObject({
      code: 'imports.reference_missing',
      problem: { params: { missing: 'partner,number,documentDate' } },
    });
    const wrong = s.declaration({
      taxes: [{ tvaCode: 'TVA19', baseHt: '826944', tvaAmount: '157000' }],
    });
    expect(await s.act(api.importFiles.addCharges, file, wrong)).toMatchObject({
      code: 'imports.tva_mismatch',
      problem: { params: { expected: '157119.3600' } },
    });
  });

  it('a file changed by somebody else, a rate for dinars, a service, and changes after the reception', async () => {
    const s = await importer();
    const empty = await s.open();
    expect(await s.act(api.importFiles.receive, empty)).toMatchObject({
      code: 'imports.nothing_to_receive',
    });
    const file = await s.step(api.importFiles.addInvoice, empty, s.invoice());
    expect(await s.act(api.importFiles.addInvoice, empty, s.invoice())).toMatchObject({
      code: 'resource.version_conflict',
    });
    const service = await goods(s.c, {
      kind: 'SERVICE',
      packagings: [{ level: 'BASE', nameFr: 'Unité', containsQuantity: '1' }],
    });
    const lines = [{ productId: service.id, quantity: '1', unitPriceForeign: '1' }];
    expect(await s.act(api.importFiles.addInvoice, file, s.invoice({ lines }))).toMatchObject({
      problem: { fields: [{ path: 'lines.0.productId', code: 'not_goods' }] },
    });
    const local = await s.open({ currencyCode: 'DZD' });
    expect(await s.act(api.importFiles.addInvoice, local, s.invoice())).toMatchObject({
      problem: { fields: [{ path: 'exchangeRate', code: 'must_be_one' }] },
    });
    const received = await s.step(api.importFiles.receive, file);
    expect(await s.act(api.importFiles.addInvoice, received, s.invoice())).toMatchObject({
      code: 'imports.file_locked',
    });
    expect(await s.act(api.importFiles.update, received, { supplierId: s.agent })).toMatchObject({
      problem: { fields: [{ path: 'supplierId', code: 'fixed_by_reception' }] },
    });
    // The rest of the header stays open for papers that arrive late.
    expect(
      (await s.step(api.importFiles.update, received, { domiciliationNo: '160101-26' }))
        .domiciliationNo,
    ).toBe('160101-26');
  });

  it('a second reception of the same file, even at the same moment', async () => {
    const s = await importer();
    const file = await s.step(api.importFiles.addInvoice, await s.open(), s.invoice());
    const answers = await Promise.all([
      s.act(api.importFiles.receive, file),
      s.act(api.importFiles.receive, file),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect((await s.stock('THE')).onHand).toBe('2400.0000');
  });
});

describe('the header', () => {
  it('follows the goods by their dates, numbers files in order and remembers rates', async () => {
    const s = await importer();
    const [one, two] = await Promise.all([s.open(), s.open()]);
    expect([one.number, two.number].sort()).toEqual(['IMP-2026-0001', 'IMP-2026-0002']);
    const shipped = await s.step(api.importFiles.update, one, { shippedOn: '2026-05-25' });
    expect(shipped.status).toBe('IN_TRANSIT');
    expect(await s.act(api.importFiles.update, shipped, { arrivedOn: '2026-05-01' })).toMatchObject(
      { problem: { fields: [{ path: 'arrivedOn', code: 'before_shipping' }] } },
    );
    let file = await s.step(api.importFiles.update, shipped, {
      arrivedOn: '2026-06-05',
      d10Number: 'D10-77',
      d10Date: '2026-06-08',
      customsRate: '146.2',
      containerNumbers: ['msku1234567', 'MSKU1234567'],
    });
    expect(file).toMatchObject({ status: 'CUSTOMS', containerNumbers: ['MSKU1234567'] });
    file = await s.step(api.importFiles.addInvoice, file, s.invoice());
    const { currencies } = ok(await s.c.call(api.exchangeRates.list));
    expect(currencies.find((row) => row.code === 'EUR')).toMatchObject({
      invoiceRate: { date: '2026-05-20', rate: '145.50000000' },
      customsRate: { date: '2026-06-08', rate: '146.20000000' },
    });
    // The paper takes the number and the date of the declaration.
    const typed = s.declaration({ number: null, documentDate: null });
    file = await s.step(api.importFiles.addCharges, file, typed);
    expect(file.chargeDocuments).toMatchObject([{ number: 'D10-77', documentDate: '2026-06-08' }]);
    const found = ok(await s.c.call(api.importFiles.list, { query: { q: 'D10-77' } }));
    expect(found.items.map((item) => item.number)).toEqual([file.number]);
  });
});

describe('the module switch and the permissions', () => {
  it('leaves no route when off, and every figure intact when it comes back', async () => {
    const s = await importer();
    const file = await ready(s);
    w.rights.set(s.c.tenantId, { modules: { import_d10: false } });
    for (const endpoint of [
      ...Object.values(api.importFiles),
      api.landedCosts.list,
      api.exchangeRates.list,
    ]) {
      const answer = await s.c.call(endpoint, {
        params: { id: file.id, partId: file.id },
        ...(endpoint.method === 'GET' ? {} : { body: {} }),
      });
      expect([endpoint.id, answer.status]).toEqual([endpoint.id, 404]);
    }
    // Buying and stock go on without it.
    expect((await s.c.call(api.suppliers.list)).status).toBe(200);
    const findings = await w.db.withPlatform(async (tx) => {
      await w.db.setTenant(tx, s.c.tenantId);
      return importPreflight.run(tx, s.c.tenantId);
    });
    expect(findings).toEqual({
      blockers: [],
      warnings: [{ code: 'preflight.import_d10.open_file', count: 1 }],
    });
    w.rights.set(s.c.tenantId, {});
    expect(ok(await s.c.call(api.importFiles.get, { params: { id: file.id } }))).toEqual(file);
  });

  it('separates reading, preparing and validating', async () => {
    const s = await importer();
    const file = await s.step(api.importFiles.addInvoice, await s.open(), s.invoice());
    const params = { id: file.id };
    const body = { version: file.version };
    const reader = await s.c.person(['imports.file.read']);
    expect((await reader.call(api.importFiles.get, { params })).status).toBe(200);
    expect(
      (await reader.call(api.importFiles.update, { params, body: { ...body, notes: 'x' } })).status,
    ).toBe(403);
    const clerk = await s.c.person(['imports.file.read', 'imports.file.manage']);
    expect((await clerk.call(api.importFiles.receive, { params, body })).status).toBe(403);
    const stranger = await s.c.person([]);
    expect((await stranger.call(api.importFiles.list)).status).toBe(403);
  });

  it('shows lots only to those who bought them', async () => {
    const s = await importer();
    const lines = [s.line(s.tea, '1', '24', { lotNumber: 'L1', expiryDate: '2027-06-01' })];
    const file = await s.step(api.importFiles.addInvoice, await s.open(), s.invoice({ lines }));
    expect(file.invoices[0]?.lines[0]).toMatchObject({ lotNumber: 'L1', expiryDate: '2027-06-01' });
    w.rights.set(s.c.tenantId, { modules: { batch_fefo: false } });
    const bare = ok(await s.c.call(api.importFiles.get, { params: { id: file.id } }));
    expect(bare.invoices[0]?.lines[0]).not.toHaveProperty('lotNumber');
    expect((await s.act(api.importFiles.addInvoice, file, s.invoice({ lines }))).status).toBe(400);
  });

  it('never shows a file to another customer', async () => {
    const s = await importer();
    const file = await s.open();
    const other = await w.customer();
    expect((await other.call(api.importFiles.get, { params: { id: file.id } })).status).toBe(404);
    expect(ok(await other.call(api.importFiles.list)).items).toEqual([]);
  });
});
