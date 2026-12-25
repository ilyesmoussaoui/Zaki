import { api, EVENTS } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purchaseDocumentPrint as printed } from '@zaki/print';
import { goods, warehouse } from '../../testing/goods.js';
import { createWorld, ok, type Customer, type World } from '../../testing/world.js';
import { packagingDeposits } from '../inventory/index.js';
import { createPartners, type Partners } from '../partners/index.js';
import {
  countInvoicesInDraft,
  createPurchasing,
  purchaseDeclarationCheck,
  purchaseDocumentPrint,
  purchaseReader,
  supplierSettlements,
} from './index.js';
import { purchaseDocumentSerializer } from './use-cases/chain-serializer.js';

let w: World;
const partners: Partners = createPartners({ SUPPLIER: supplierSettlements });
beforeAll(async () => {
  w = await createWorld(({ deps, fiscal, inventory }) => [
    createPurchasing({ ...deps, fiscal, inventory, partners, deposits: packagingDeposits }).module,
  ]);
});
afterAll(() => w?.close());

type Body = Record<string, unknown>;
type Line = Record<string, unknown>;

async function shop(terms: Body = {}) {
  const c = await w.customer();
  const depot = await warehouse(w, c);
  const water = await goods(c, { sku: 'EAU' });
  const supplier = ok(
    await c.call(api.suppliers.create, {
      body: {
        legalName: 'SARL Source Pure',
        nif: '000016001234567',
        address: 'Zone industrielle, Rouiba',
        paymentTermDays: 30,
        ...terms,
      },
    }),
  );
  const carton = water.packagings.find((k) => k.level === 'CARTON')?.id ?? '';
  const cartons = (quantity: string, unitPriceHt: string, more: Line = {}): Line => ({
    productId: water.id,
    packagingId: carton,
    quantity,
    unitPriceHt,
    ...more,
  });
  const draft = async (type: string, lines: Line[], more: Body = {}) =>
    ok(
      await c.call(api.purchaseDocuments.create, {
        body: { type, supplierId: supplier.id, lines, ...more },
      }),
    );
  type Doc = Awaited<ReturnType<typeof draft>>;
  const validate = (doc: Doc) =>
    c.call(api.purchaseDocuments.validate, {
      params: { id: doc.id },
      body: { version: doc.version },
    });
  let invoices = 0;
  const reference = () => ({
    supplierNumber: `F-${++invoices}`,
    supplierDate: '2026-06-14',
  });
  const convert = async (to: string, ...sources: Doc[]) =>
    ok(
      await c.call(api.purchaseDocuments.convert, {
        body: { to, sourceIds: sources.map((doc) => doc.id) },
      }),
    );
  const read = async (doc: { id: string }) =>
    ok(await c.call(api.purchaseDocuments.get, { params: { id: doc.id } }));
  /** Fills in what a converted draft lacks, and may change its lines. */
  const edit = async (doc: Doc, more: Body = {}, lines: Line = {}) =>
    ok(
      await c.call(api.purchaseDocuments.update, {
        params: { id: doc.id },
        body: {
          version: doc.version,
          supplierId: doc.supplierId,
          warehouseId: doc.warehouseId,
          correctsId: doc.correctsId,
          returnsGoods: doc.returnsGoods,
          discountAmount: doc.discountAmount,
          lines: doc.lines.map((line) => ({
            productId: line.productId,
            packagingId: line.packagingId,
            description: line.description,
            quantity: line.packagingQuantity,
            unitPriceHt: line.unitPriceHt,
            discountRate: line.discountRate,
            tvaCode: line.tvaCode,
            sourceLineId: line.sourceLineId,
            ...lines,
          })),
          ...more,
        },
      }),
    );
  const stock = async () => {
    const [row] = ok(await c.call(api.stock.levels, { query: { q: 'EAU' } })).items;
    return { onHand: row?.onHand, pmp: row?.pmp, value: row?.stockValue };
  };
  const owed = async () =>
    ok(await c.call(api.suppliers.get, { params: { id: supplier.id } })).balance;
  return {
    ...{ c, depot, water, supplier, cartons },
    ...{ draft, validate, reference, convert, read, edit, stock, owed },
  };
}
const eventOf = async (c: Customer, id: string) => {
  const [row] = await w.t.sql<{ payload: unknown }>(
    `SELECT payload FROM outbox_events
      WHERE tenant_id = $1 AND aggregate_id = $2 AND event_type = 'purchasing.document.validated.v1'`,
    [c.tenantId, id],
  );
  return EVENTS['purchasing.document.validated.v1'].parse(row?.payload);
};

describe('buying goods', () => {
  it('goes from an order to a receipt to an invoice, and moves stock once', async () => {
    const s = await shop();
    const order = ok(await s.validate(await s.draft('BON_COMMANDE', [s.cartons('10', '1200')])));
    expect(order).toMatchObject({ status: 'VALIDATED', fulfilmentStatus: 'OPEN' });
    expect((await s.stock()).onHand).toBe('0.0000');

    // Six cartons arrive, the rest later.
    const first = await s.edit(await s.convert('BON_RECEPTION', order), {}, { quantity: '6' });
    const received = ok(await s.validate(first));
    expect(await s.stock()).toEqual({ onHand: '144.0000', pmp: '50.0000', value: '7200.0000' });
    expect(await s.read(order)).toMatchObject({
      fulfilmentStatus: 'PARTIAL',
      lines: [{ remainingQuantity: '96.0000' }],
    });
    const rest = await s.convert('BON_RECEPTION', order);
    expect(rest.lines).toMatchObject([{ packagingQuantity: '4.0000' }]);
    const second = ok(await s.validate(rest));
    expect((await s.read(order)).fulfilmentStatus).toBe('COMPLETE');
    // Nothing is owed before the invoice.
    expect(await s.owed()).toBe('0.0000');

    // One invoice for both deliveries, 48 DA dearer per carton than agreed.
    const bill = await s.edit(
      await s.convert('FACTURE_FOURNISSEUR', received, second),
      s.reference(),
      { unitPriceHt: '1248' },
    );
    expect(bill.lines).toHaveLength(2);
    expect(bill.warnings.map((x) => x.code)).toEqual(['price_changed', 'price_changed']);
    const invoice = ok(await s.validate(bill));
    expect(invoice).toMatchObject({
      totalHt: '12480.0000',
      totalTva: '2371.2000',
      totalTtc: '14851.2000',
      dueDate: '2026-07-14',
      settlementStatus: 'UNPAID',
      taxes: [{ isDeductible: true }],
    });
    expect(await s.stock()).toEqual({ onHand: '240.0000', pmp: '52.0000', value: '12480.0000' });
    expect(await s.owed()).toBe('14851.2000');
    expect((await s.read(received)).fulfilmentStatus).toBe('COMPLETE');
    expect(await eventOf(s.c, invoice.id)).toMatchObject({
      goodsHt: '12480.0000',
      tvaDeductible: '2371.2000',
      ttc: '14851.2000',
    });
  });

  it('receives goods with an invoice that comes alone, and keeps transport out of the stock', async () => {
    const s = await shop();
    const transport = {
      description: 'Transport',
      tvaCode: 'TVA19',
      quantity: '1',
      unitPriceHt: '500',
    };
    const invoice = ok(
      await s.validate(
        await s.draft('FACTURE_FOURNISSEUR', [s.cartons('10', '1200'), transport], s.reference()),
      ),
    );
    expect(await s.stock()).toEqual({ onHand: '240.0000', pmp: '50.0000', value: '12000.0000' });
    expect(await eventOf(s.c, invoice.id)).toMatchObject({
      goodsHt: '12000.0000',
      charges: [{ accountCode: null, ht: '500.0000' }],
      ttc: '14875.0000',
    });
    const { items } = ok(await s.c.call(api.suppliers.products, { params: { id: s.supplier.id } }));
    expect(items).toMatchObject([{ sku: 'EAU', lastPriceHt: '1200.0000' }]);
  });

  it('shares a discount into the cost, and takes the TVA the supplier printed', async () => {
    const s = await shop();
    const lines = [s.cartons('3', '333.33')];
    const more = { ...s.reference(), discountAmount: '0.99' };
    const tva = (tvaAmount: string) => ({ supplierTva: [{ tvaCode: 'TVA19', tvaAmount }] });
    // 999.00 at 19 % is 189.81.
    const refused = await s.c.call(api.purchaseDocuments.create, {
      body: {
        type: 'FACTURE_FOURNISSEUR',
        supplierId: s.supplier.id,
        lines,
        ...more,
        ...tva('191'),
      },
    });
    expect(refused).toMatchObject({
      code: 'purchasing.supplier_tva_mismatch',
      problem: { params: { expected: '189.8100' } },
    });
    const draft = await s.draft('FACTURE_FOURNISSEUR', lines, { ...more, ...tva('189.80') });
    expect(ok(await s.validate(draft))).toMatchObject({
      totalHt: '999.0000',
      totalTva: '189.8000',
      totalTtc: '1188.8000',
    });
    expect((await s.stock()).pmp).toBe('13.8750');
  });

  it('refuses the same supplier invoice twice, and one without its number', async () => {
    const s = await shop();
    const more = s.reference();
    const one = await s.draft('FACTURE_FOURNISSEUR', [s.cartons('1', '1200')], more);
    const two = await s.draft('FACTURE_FOURNISSEUR', [s.cartons('1', '1200')], more);
    const answers = await Promise.all([s.validate(one), s.validate(two)]);
    expect(answers.map((a) => a.code).sort()).toEqual([
      'purchasing.duplicate_supplier_number',
      undefined,
    ]);
    const bare = await s.draft('FACTURE_FOURNISSEUR', [s.cartons('1', '1200')]);
    expect(await s.validate(bare)).toMatchObject({
      code: 'purchasing.supplier_reference_missing',
    });
    expect((await s.stock()).onHand).toBe('24.0000');
  });

  it('never bills more than was received', async () => {
    const s = await shop();
    const received = ok(await s.validate(await s.draft('BON_RECEPTION', [s.cartons('5', '1200')])));
    const bill = await s.edit(await s.convert('FACTURE_FOURNISSEUR', received), s.reference(), {
      quantity: '6',
    });
    expect(await s.validate(bill)).toMatchObject({
      code: 'purchasing.quantity_exceeds_source',
      problem: { params: { lineNo: 1, remaining: '120.0000' } },
    });
  });

  it('says why TVA cannot be deducted', async () => {
    const s = await shop({ nif: null });
    const draft = await s.draft('FACTURE_FOURNISSEUR', [s.cartons('1000', '1200')], {
      ...s.reference(),
      paymentMode: 'CASH',
    });
    expect(draft.warnings).toMatchObject([
      { code: 'supplier_identity_incomplete', params: { missing: 'nif' } },
      { code: 'cash_over_limit' },
    ]);
    const invoice = ok(await s.validate(draft));
    expect(invoice.taxes).toMatchObject([
      { isDeductible: false, nonDeductibleReason: 'MISSING_IDENTITY' },
    ]);
    expect(await eventOf(s.c, invoice.id)).toMatchObject({
      tvaDeductible: '0.0000',
      tvaNonDeductible: '228000.0000',
    });
  });

  it('is frozen, chained and rebuilt by the verifier', async () => {
    const s = await shop();
    const invoice = ok(
      await s.validate(
        await s.draft('FACTURE_FOURNISSEUR', [s.cartons('1', '1200')], s.reference()),
      ),
    );
    const [entry] = await w.t.sql<{ canonical_text: string }>(
      'SELECT canonical_text FROM isca_chain_entries WHERE record_id = $1',
      [invoice.id],
    );
    const rebuilt = await s.c.read((tx) => purchaseDocumentSerializer.payloads(tx, [invoice.id]));
    expect(JSON.parse(entry?.canonical_text ?? '')).toEqual(rebuilt.get(invoice.id));
    await expect(
      s.c.read((tx) =>
        tx.purchaseDocument.updateMany({ where: { id: invoice.id }, data: { totalHt: '1' } }),
      ),
    ).rejects.toThrow();
  });
});

describe('a supplier credit note', () => {
  const invoiced = async () => {
    const s = await shop();
    const invoice = ok(
      await s.validate(
        await s.draft('FACTURE_FOURNISSEUR', [s.cartons('10', '1200')], s.reference()),
      ),
    );
    return { ...s, invoice };
  };

  it('sends goods back and reduces the invoice', async () => {
    const s = await invoiced();
    const draft = await s.edit(await s.convert('AVOIR_FOURNISSEUR', s.invoice), s.reference(), {
      quantity: '4',
    });
    const avoir = ok(await s.validate(draft));
    expect(avoir).toMatchObject({ totalTtc: '5712.0000', returnsGoods: true });
    expect(await s.stock()).toMatchObject({ onHand: '144.0000', value: '7200.0000' });
    expect(await s.owed()).toBe('8568.0000');
    expect(await s.read(s.invoice)).toMatchObject({
      cancellationStatus: 'PARTIALLY_CREDITED',
      settlementStatus: 'PARTIAL',
      settledAmount: '5712.0000',
      lines: [{ remainingQuantity: '144.0000' }],
    });
    const [avoirs, references] = await s.c.read(async (tx) => [
      await purchaseReader.avoirsOf(tx, s.invoice.id),
      await purchaseReader.references(tx, [s.invoice.id]),
    ]);
    expect(avoirs).toEqual([avoir.id]);
    expect(references.get(s.invoice.id)).toBe('F-1');
    const last = await s.edit(await s.convert('AVOIR_FOURNISSEUR', s.invoice), s.reference());
    ok(await s.validate(last));
    expect(await s.read(s.invoice)).toMatchObject({
      cancellationStatus: 'CANCELLED',
      settlementStatus: 'PAID',
    });
    expect([await s.owed(), (await s.stock()).value]).toEqual(['0.0000', '0.0000']);
  });

  it('lowers a price without moving goods, and never by more than was billed', async () => {
    const s = await invoiced();
    const line = {
      sourceLineId: s.invoice.lines[0]?.id,
      productId: s.water.id,
      packagingId: s.invoice.lines[0]?.packagingId,
    };
    const reduce = async (unitPriceHt: string) =>
      s.validate(
        await s.draft('AVOIR_FOURNISSEUR', [{ ...line, quantity: '10', unitPriceHt }], {
          ...s.reference(),
          correctsId: s.invoice.id,
        }),
      );
    ok(await reduce('120'));
    expect(await s.stock()).toEqual({ onHand: '240.0000', pmp: '45.0000', value: '10800.0000' });
    expect(await reduce('1081')).toMatchObject({ code: 'purchasing.credit_exceeds_invoice' });
    expect(await s.owed()).toBe('12852.0000');
  });
});

describe('what other modules read', () => {
  it('prints an order, and never the invoice of a supplier', async () => {
    const s = await shop();
    const order = await s.draft('BON_COMMANDE', [s.cartons('10', '1200')]);
    const invoice = await s.draft('FACTURE_FOURNISSEUR', [s.cartons('10', '1200')], s.reference());
    const print = (id: string) => s.c.read((tx) => purchaseDocumentPrint(tx, s.c.context(), id));
    const company = { legalName: 'SARL Essai', address: 'Alger' };
    expect(printed.parse({ ...(await print(order.id)), company })).toMatchObject({
      documentType: 'BON_COMMANDE',
      number: null,
      supplier: { legalName: 'SARL Source Pure' },
      lines: [{ packagingLabel: 'Carton', quantity: '10.0000', lineHt: '12000.0000' }],
    });
    expect(await print(invoice.id)).toBeNull();

    const inDraft = (from: string, to: string) =>
      s.c.read((tx) => countInvoicesInDraft(tx, { ...s.c.context(), from, to }));
    expect(await inDraft('2026-06-01', '2026-06-30')).toBe(1);
    expect(await inDraft('2026-05-01', '2026-05-31')).toBe(0);
    const june = { ...s.c.context(), from: '2026-06-01', to: '2026-06-30' };
    expect(await s.c.read((tx) => purchaseDeclarationCheck(tx, june))).toEqual([
      { code: 'PURCHASES_NOT_ENTERED', severity: 'WARNING', count: 1, params: {} },
    ]);
  });
});

describe('suppliers', () => {
  it('keeps an account with a running balance', async () => {
    const s = await shop();
    for (const price of ['1000', '2000']) {
      ok(
        await s.validate(
          await s.draft('FACTURE_FOURNISSEUR', [s.cartons('1', price)], s.reference()),
        ),
      );
    }
    const statement = ok(
      await s.c.call(api.suppliers.statement, {
        params: { id: s.supplier.id },
        query: { from: '2026-06-01', to: '2026-06-30' },
      }),
    );
    expect(statement.items.map((item) => item.balance)).toEqual(['1190.0000', '3570.0000']);
    expect(statement).toMatchObject({ openingBalance: '0.0000', closingBalance: '3570.0000' });
  });

  it('refuses to order from a blocked supplier', async () => {
    const s = await shop();
    const draft = await s.draft('BON_COMMANDE', [s.cartons('1', '1200')]);
    ok(
      await s.c.call(api.suppliers.update, {
        params: { id: s.supplier.id },
        body: { version: s.supplier.version, isBlocked: true },
      }),
    );
    expect(await s.validate(draft)).toMatchObject({ code: 'purchasing.supplier_blocked' });
  });

  it('is seen by nobody else', async () => {
    const [mine, theirs] = [await shop(), await shop()];
    const doc = await mine.draft('BON_COMMANDE', [mine.cartons('1', '1200')]);
    const open = await theirs.c.call(api.purchaseDocuments.get, { params: { id: doc.id } });
    const foreign = await theirs.c.call(api.purchaseDocuments.create, {
      body: {
        type: 'BON_COMMANDE',
        supplierId: mine.supplier.id,
        lines: [theirs.cartons('1', '1200')],
      },
    });
    expect([open.status, foreign.status]).toEqual([404, 404]);
    const reader = await mine.c.person(['purchasing.document.read']);
    expect(
      await reader.call(api.purchaseDocuments.validate, {
        params: { id: doc.id },
        body: { version: doc.version },
      }),
    ).toMatchObject({ status: 403 });
  });
});
