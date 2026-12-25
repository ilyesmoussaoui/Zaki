import { api, EVENTS } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goods, partner, salesDocument } from '../../testing/goods.js';
import { createWorld, ok, type Customer, type World } from '../../testing/world.js';
import { createPackagingDeposits, type DepositRequest } from '../inventory/index.js';
import { createPartners } from '../partners/index.js';
import { createPurchasing, supplierSettlements } from './index.js';

const partners = createPartners({ SUPPLIER: supplierSettlements });
let w: World;
let packaging: ReturnType<typeof createPackagingDeposits>;
beforeAll(async () => {
  w = await createWorld(({ deps, fiscal, inventory }) => {
    packaging = createPackagingDeposits({ ...deps, partners });
    const { deposits } = packaging;
    return [
      packaging.module,
      createPurchasing({ ...deps, fiscal, inventory, partners, deposits }).module,
    ];
  });
});
afterAll(() => w?.close());

/** Bottles in cartons, one crate at 200 DA per carton. */
async function bottler() {
  const modules = { packaging_deposits: true, batch_fefo: true };
  const c = await w.customer({ modules });
  const crate = ok(
    await c.call(api.returnables.create, {
      body: { code: 'casier', nameFr: 'Casier 24', nameAr: 'صندوق', depositAmount: '200' },
    }),
  );
  const water = await goods(c);
  const id = (level: string) => water.packagings.find((k) => k.level === level)?.id ?? '';
  const [carton, bottle] = [id('CARTON'), id('BASE')];
  ok(
    await c.call(api.returnables.setOfProduct, {
      params: { id: water.id },
      body: { items: [{ packagingId: carton, returnableId: crate.id, quantity: '1' }] },
    }),
  );
  const client = await partner(w, c, { legal_name: 'Supérette Nour' });
  const record = (kind: string, quantity: string, more: object = {}, partnerId: string = client) =>
    c.call(api.packagingDeposits.record, {
      body: { partnerId, kind, lines: [{ returnableId: crate.id, quantity }], ...more },
    });
  /** What sales does when it validates a document. */
  const document = async (
    direction: 'CHARGE' | 'CREDIT',
    packagingQuantity: string,
    more: Partial<DepositRequest> = {},
  ) => {
    const doc = await salesDocument(w, c, [water.id]);
    const request: DepositRequest = {
      kind: 'SALE',
      documentId: doc.id,
      partnerId: client,
      direction,
      lines: [{ packagingId: carton, packagingQuantity }],
      ...more,
    };
    const { total } = await c.validate(async (tx, v) => {
      const prepared = await packaging.deposits.prepare(tx, v, request);
      await packaging.deposits.move(tx, v, request);
      return prepared;
    });
    return { id: doc.id, total };
  };
  const held = async (partnerId: string = client) => {
    const { items, amount } = ok(
      await c.call(api.packagingDeposits.ofPartner, { params: { id: partnerId } }),
    );
    return [Number(items[0]?.quantity ?? 0), Number(amount)];
  };
  const owed = async (side: 'CUSTOMER' | 'SUPPLIER' = 'CUSTOMER', partnerId: string = client) => {
    const [row] = await w.t.sql<{ sum: string | null }>(
      `SELECT sum(amount)::numeric(18, 2)::text FROM partner_ledger_entries
        WHERE tenant_id = $1 AND partner_id = $2 AND side::text = $3`,
      [c.tenantId, partnerId, side],
    );
    return Number(row?.sum ?? 0);
  };
  return { c, modules, crate, water, carton, bottle, client, record, document, held, owed };
}

describe('packaging of sales documents', () => {
  it('counts whole crates, and only once from the BL to the invoice', async () => {
    const s = await bottler();
    const bl = await s.document('CHARGE', '2.5');
    expect(bl.total).toBe('600.0000');
    expect(await s.held()).toEqual([3, 600]);
    const invoice = await s.document('CHARGE', '2.5', { sourceDocumentIds: [bl.id] });
    expect(invoice.total).toBe('600.0000');
    expect(await s.held()).toEqual([3, 600]);
    // One more crate on the invoice than was delivered.
    await s.document('CHARGE', '3', {
      sourceDocumentIds: [bl.id],
      chosen: [{ returnableId: s.crate.id, quantity: '4' }],
    });
    expect(await s.held()).toEqual([4, 800]);
  });

  it('keeps the deposit of the delivery when the price of a crate changes', async () => {
    const s = await bottler();
    const bl = await s.document('CHARGE', '2');
    ok(
      await s.c.call(api.returnables.update, {
        params: { id: s.crate.id },
        body: { version: s.crate.version, depositAmount: '250' },
      }),
    );
    expect((await s.document('CHARGE', '2', { sourceDocumentIds: [bl.id] })).total).toBe(
      '400.0000',
    );
    expect((await s.document('CHARGE', '1')).total).toBe('250.0000');
  });

  it('takes back no more than the client still holds', async () => {
    const s = await bottler();
    const invoice = await s.document('CHARGE', '5');
    ok(await s.record('CLIENT_RETURN', '3'));
    const from = { sourceDocumentIds: [invoice.id] };
    await expect(
      s.document('CREDIT', '5', { ...from, chosen: [{ returnableId: s.crate.id, quantity: '5' }] }),
    ).rejects.toMatchObject({ code: 'inventory.deposit_exceeds_balance' });
    expect((await s.document('CREDIT', '5', from)).total).toBe('400.0000');
    expect(await s.held()).toEqual([0, 0]);
  });
});

describe('packaging that moves on its own', () => {
  it('credits what the client brings back, at what was charged for it', async () => {
    const s = await bottler();
    await s.document('CHARGE', '2');
    await s.document('CHARGE', '1', {
      chosen: [{ returnableId: s.crate.id, quantity: '1', unitDeposit: '350' }],
    });
    expect(await s.held()).toEqual([3, 750]);
    const back = ok(await s.record('CLIENT_RETURN', '2'));
    expect(back.movements).toMatchObject([
      { flow: 'RETURNED_BY_PARTNER', quantity: '-2.0000', amount: '-500.0000' },
    ]);
    expect([await s.held(), await s.owed()]).toEqual([[1, 250], -500]);
    expect(await s.record('CLIENT_RETURN', '2')).toMatchObject({
      status: 409,
      code: 'inventory.deposit_exceeds_balance',
    });
    const [row] = await w.t.sql<{ payload: unknown }>(
      `SELECT payload FROM outbox_events
        WHERE tenant_id = $1 AND event_type = 'inventory.deposit.recorded.v1'`,
      [s.c.tenantId],
    );
    expect(EVENTS['inventory.deposit.recorded.v1'].parse(row?.payload)).toMatchObject({
      side: 'CUSTOMER',
      label: 'Retour d’emballages consignés, Supérette Nour',
      amount: '-500.0000',
      accountAmount: '-500.0000',
    });

    const undo = () =>
      s.c.call(api.packagingDeposits.reverse, {
        params: { id: back.movements[0]?.id ?? '' },
        body: { reason: 'Autre client' },
      });
    ok(await undo());
    expect([await s.held(), await s.owed()]).toEqual([[3, 750], 0]);
    expect(await undo()).toMatchObject({ code: 'inventory.already_reversed' });
  });

  it('charges a lost crate without touching the account: it was already invoiced', async () => {
    const s = await bottler();
    await s.document('CHARGE', '3');
    expect(await s.record('LOSS', '1')).toMatchObject({ status: 400 });
    ok(await s.record('LOSS', '1', { note: 'Cassé chez le client' }));
    expect([await s.held(), await s.owed()]).toEqual([[2, 400], 0]);
  });

  it('starts with the crates clients already had', async () => {
    const s = await bottler();
    ok(await s.record('ADJUSTMENT', '12', { note: 'Reprise de l’ancien système' }));
    expect([await s.held(), await s.owed()]).toEqual([[12, 2400], 0]);
    const { items } = ok(await s.c.call(api.packagingDeposits.balances));
    expect(items).toMatchObject([{ partnerName: 'Supérette Nour', amount: '2400.0000' }]);
    const theirs = ok(
      await s.c.call(api.packagingDeposits.balances, { query: { show: 'theirs' } }),
    );
    expect(theirs.items).toEqual([]);
    const moves = ok(await s.c.call(api.packagingDeposits.movements, { query: { q: 'nour' } }));
    expect(moves.items).toMatchObject([
      { flow: 'ADJUSTMENT', note: 'Reprise de l’ancien système' },
    ]);
  });

  it('is for those who have the right', async () => {
    const s = await bottler();
    const reader = await s.c.person(['inventory.deposit.read']);
    ok(await reader.call(api.packagingDeposits.balances));
    const body = {
      partnerId: s.client,
      kind: 'CLIENT_RETURN',
      lines: [{ returnableId: s.crate.id, quantity: '1' }],
    };
    expect(await reader.call(api.packagingDeposits.record, { body })).toMatchObject({
      status: 403,
    });
  });
});

/** The same company buys: crates of the supplier, and lots. */
async function buying(s: Awaited<ReturnType<typeof bottler>>) {
  const supplier = ok(
    await s.c.call(api.suppliers.create, {
      body: { legalName: 'Source Pure', nif: '000016001234567', address: 'Rouiba' },
    }),
  );
  const line = {
    productId: s.water.id,
    packagingId: s.carton,
    quantity: '10',
    unitPriceHt: '1000',
  };
  const create = (type: string, more: object = {}, lines: object = {}) =>
    s.c.call(api.purchaseDocuments.create, {
      body: { type, supplierId: supplier.id, lines: [{ ...line, ...lines }], ...more },
    });
  const read = async (id: string) =>
    ok(await s.c.call(api.purchaseDocuments.get, { params: { id } }));
  const validate = async (id: string) =>
    s.c.call(api.purchaseDocuments.validate, {
      params: { id },
      body: { version: (await read(id)).version },
    });
  const convert = async (to: string, id: string) =>
    ok(await s.c.call(api.purchaseDocuments.convert, { body: { to, sourceIds: [id] } }));
  /** Adds what a supplier prints on an invoice. */
  const signed = async (id: string) => {
    const doc = await read(id);
    return ok(
      await s.c.call(api.purchaseDocuments.update, {
        params: { id },
        body: {
          version: doc.version,
          supplierId: supplier.id,
          correctsId: doc.correctsId,
          returnsGoods: doc.returnsGoods,
          supplierNumber: `F-${id.slice(-6)}`,
          supplierDate: '2026-06-14',
          ...(doc.packagingDepositsTyped && {
            packagingDeposits: doc.packagingDeposits?.map(({ returnableId, quantity }) => ({
              returnableId,
              quantity,
            })),
          }),
          lines: doc.lines.map((row) => ({
            productId: row.productId,
            packagingId: row.packagingId,
            quantity: row.packagingQuantity,
            unitPriceHt: row.unitPriceHt,
            sourceLineId: row.sourceLineId,
            ...(row.lotNumber === undefined
              ? {}
              : { lotNumber: row.lotNumber, expiryDate: row.expiryDate }),
          })),
        },
      }),
    );
  };
  return { supplier, create, read, validate, convert, signed };
}

describe('packaging and lots of a supplier', () => {
  it('owes the crates with the invoice, and gets them off with the avoir', async () => {
    const s = await bottler();
    const b = await buying(s);
    const receipt = ok(
      await b.create('BON_RECEPTION', {
        packagingDeposits: [{ returnableId: s.crate.id, quantity: '8', unitDeposit: '150' }],
      }),
    );
    expect(receipt).toMatchObject({
      totalTtc: '11900.0000',
      packagingDepositTotal: '1200.0000',
      netPayable: '13100.0000',
    });
    ok(await b.validate(receipt.id));
    expect(await s.held(b.supplier.id)).toEqual([-8, -1200]);

    const invoice = await b.signed((await b.convert('FACTURE_FOURNISSEUR', receipt.id)).id);
    // The eight crates that were counted, not the ten the cartons would call for.
    expect(invoice).toMatchObject({
      packagingDepositsTyped: true,
      packagingDepositTotal: '1200.0000',
      netPayable: '13100.0000',
    });
    ok(await b.validate(invoice.id));
    expect(await s.held(b.supplier.id)).toEqual([-8, -1200]);
    expect(await s.owed('SUPPLIER', b.supplier.id)).toBe(13100);

    ok(await s.record('SUPPLIER_RETURN', '3', {}, b.supplier.id));
    expect(await s.held(b.supplier.id)).toEqual([-5, -750]);
    expect(await s.owed('SUPPLIER', b.supplier.id)).toBe(12650);

    const avoir = await b.signed((await b.convert('AVOIR_FOURNISSEUR', invoice.id)).id);
    expect(avoir).toMatchObject({
      packagingDepositsTyped: false,
      packagingDepositTotal: '750.0000',
    });
    ok(await b.validate(avoir.id));
    expect(await s.held(b.supplier.id)).toEqual([0, 0]);
    expect(await s.owed('SUPPLIER', b.supplier.id)).toBe(0);
  });

  it('receives a lot, warns about it, and sends the same lot back', async () => {
    const s = await bottler();
    const b = await buying(s);
    const version = ok(await s.c.call(api.products.get, { params: { id: s.water.id } })).version;
    ok(
      await s.c.call(api.products.update, {
        params: { id: s.water.id },
        body: { version, tracksLots: true },
      }),
    );
    const bare = ok(await b.create('BON_RECEPTION'));
    expect(bare.warnings.map((x) => x.code)).toContain('lot_missing');
    expect(await b.validate(bare.id)).toMatchObject({ code: 'inventory.lot_required' });
    expect(await b.create('BON_RECEPTION', {}, { expiryDate: '2026-08-01' })).toMatchObject({
      status: 400,
      problem: { fields: [{ path: 'lines.0.lotNumber', code: 'required' }] },
    });

    for (const [lotNumber, expiryDate] of [
      ['L2', '2026-12-31'],
      ['L1', '2026-08-01'],
    ]) {
      const doc = ok(await b.create('BON_RECEPTION', {}, { lotNumber, expiryDate }));
      expect(doc.warnings.some((x) => x.code === 'lot_expires_soon')).toBe(lotNumber === 'L1');
      ok(await b.validate(doc.id));
    }
    const lots = async () =>
      ok(await s.c.call(api.lots.list)).items.map((x) => [x.lotNumber, Number(x.onHand)]);
    expect(await lots()).toEqual([
      ['L1', 240],
      ['L2', 240],
    ]);

    const direct = ok(
      await b.create('FACTURE_FOURNISSEUR', {}, { lotNumber: 'L2', expiryDate: '2026-12-31' }),
    );
    const invoice = await b.signed(direct.id);
    ok(await b.validate(invoice.id));
    const avoir = await b.signed((await b.convert('AVOIR_FOURNISSEUR', invoice.id)).id);
    expect(avoir.lines[0]?.lotNumber).toBe('L2');
    ok(await b.validate(avoir.id));
    // The oldest lot is left alone: the supplier takes back what the invoice named.
    expect(await lots()).toEqual([
      ['L1', 240],
      ['L2', 240],
    ]);
  });

  it('receives one line of an order in two lots, and bills each once', async () => {
    const s = await bottler();
    const b = await buying(s);
    const order = ok(await b.create('BON_COMMANDE'));
    ok(await b.validate(order.id));
    const sourceLineId = (await b.read(order.id)).lines[0]?.id;
    const line = { productId: s.water.id, packagingId: s.carton, unitPriceHt: '1000' };
    const lot = (lotNumber: string, quantity: string) => ({
      ...line,
      ...{ sourceLineId, lotNumber, quantity, expiryDate: '2027-06-01' },
    });
    const receive = async (lines: object[]) => ok(await b.create('BON_RECEPTION', { lines }));

    const much = await receive([lot('A', '6'), lot('B', '5')]);
    expect(much.warnings).toEqual([
      expect.objectContaining({
        code: 'more_than_ordered',
        params: expect.objectContaining({ lineNo: '2' }),
      }),
    ]);
    const receipt = await receive([lot('A', '6'), lot('B', '4')]);
    expect(receipt.warnings).toEqual([]);
    ok(await b.validate(receipt.id));
    expect((await b.read(order.id)).fulfilmentStatus).toBe('COMPLETE');

    const invoice = await b.convert('FACTURE_FOURNISSEUR', receipt.id);
    expect(invoice.lines.map((x) => [x.lotNumber, Number(x.packagingQuantity)])).toEqual([
      ['A', 6],
      ['B', 4],
    ]);
    const received = invoice.lines[0]?.sourceLineId;
    expect(
      await b.create('FACTURE_FOURNISSEUR', {
        lines: ['A', 'B'].map((x) => ({ ...lot(x, '3'), sourceLineId: received })),
      }),
    ).toMatchObject({ status: 400, problem: { fields: [{ code: 'source_repeated' }] } });
  });
});

describe('without the module', () => {
  const calls = async (c: Customer, s: Awaited<ReturnType<typeof bottler>>) => [
    await c.call(api.returnables.list),
    await c.call(api.returnables.ofProduct, { params: { id: s.water.id } }),
    await c.call(api.packagingDeposits.balances),
    await c.call(api.packagingDeposits.ofPartner, { params: { id: s.client } }),
  ];
  it('knows no packaging, and finds the balances again when it is back', async () => {
    const s = await bottler();
    const b = await buying(s);
    await s.document('CHARGE', '3');
    const draft = ok(await b.create('BON_RECEPTION'));
    expect(draft.netPayable).toBe('13900.0000');
    s.modules.packaging_deposits = false;

    expect((await calls(s.c, s)).map((x) => x.status)).toEqual([404, 404, 404, 404]);
    const seen = await b.read(draft.id);
    expect(seen).not.toHaveProperty('packagingDeposits');
    expect(seen).not.toHaveProperty('packagingDepositTotal');
    expect(await b.create('BON_RECEPTION', { packagingDeposits: [] })).toMatchObject({
      status: 400,
      problem: { fields: [{ path: 'packagingDeposits', code: 'unrecognized_keys' }] },
    });
    // The draft was priced with crates. They are gone when it is validated.
    expect(ok(await b.validate(draft.id)).netPayable).toBe('11900.0000');
    expect((await s.document('CHARGE', '2')).total).toBe('0.0000');

    s.modules.packaging_deposits = true;
    expect(await s.held()).toEqual([3, 600]);
    expect(await s.held(b.supplier.id)).toEqual([0, 0]);
    expect((await calls(s.c, s)).map((x) => x.status)).toEqual([200, 200, 200, 200]);
  });

  it('gives another customer nothing to see', async () => {
    const [mine, theirs] = [await bottler(), await bottler()];
    expect((await calls(mine.c, theirs)).map((x) => x.status)).toEqual([200, 404, 200, 404]);
  });
});
