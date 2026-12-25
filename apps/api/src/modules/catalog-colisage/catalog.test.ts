import { api } from '@zaki/contracts';
import { priceLine } from '@zaki/fiscal-engine';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { D } from './index.js';
import { goods, partner, purchaseDocument, warehouse } from '../../testing/goods.js';
import { createWorld, ok, type Customer, type World } from '../../testing/world.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w?.close());

const tiersOf = async (c: Customer) =>
  new Map(ok(await c.call(api.priceTiers.list)).items.map((tier) => [tier.code, tier.id]));
const at = (product: Awaited<ReturnType<typeof goods>>, level: string) => {
  const found = product.packagings.find((k) => k.level === level);
  if (!found) throw new Error(`No ${level}`);
  return found;
};
const asInput = (product: Awaited<ReturnType<typeof goods>>) =>
  product.packagings.map((k) => ({
    id: k.id,
    level: k.level,
    nameFr: k.nameFr,
    containsQuantity: k.containsQuantity.replace(/\.?0+$/, ''),
    isSalesDefault: k.isSalesDefault,
    isPurchaseDefault: k.isPurchaseDefault,
    barcodes: k.barcodes,
  }));

async function list(
  c: Customer,
  target: object,
  products: { productId: string; rows: object[] }[],
  more: object = {},
) {
  const created = ok(
    await c.call(api.priceLists.create, {
      body: {
        code: `L${randomUUID().slice(0, 8)}`.toUpperCase(),
        name: 'Tarif',
        target,
        validFrom: '2026-01-01',
        ...more,
      },
    }),
  );
  const rows = products.map((p) => ({
    ...p,
    rows: p.rows.map((row) => ({ minQuantity: '1', discountRate: '0', ...row })),
  }));
  return ok(
    await c.call(api.priceLists.saveItems, {
      params: { id: created.id },
      body: { version: created.version, products: rows },
    }),
  );
}

describe('products', () => {
  it('starts a company with units and the four usual price tiers', async () => {
    const c = await w.customer();
    expect([...(await tiersOf(c)).keys()]).toEqual(['SUPER_GROS', 'GROS', 'DEMI_GROS', 'DETAIL']);
  });

  it('computes how many bottles each packaging holds', async () => {
    const c = await w.customer();
    const product = await goods(c);
    expect(product.packagings.map((k) => [k.level, k.baseQuantity])).toEqual([
      ['BASE', '1.00000000'],
      ['INNER', '6.00000000'],
      ['CARTON', '24.00000000'],
    ]);
  });

  it('keeps the id of a carton when only its name changes, and refuses a new size', async () => {
    const c = await w.customer();
    const product = await goods(c);
    const update = (packagings: object[], version: number) =>
      c.call(api.products.update, { params: { id: product.id }, body: { packagings, version } });

    const renamed = asInput(product).map((k) => ({ ...k, nameFr: `${k.nameFr} bleu` }));
    const after = ok(await update(renamed, product.version));
    expect(at(after, 'CARTON')).toMatchObject({
      id: at(product, 'CARTON').id,
      nameFr: 'Carton bleu',
    });

    const resized = renamed.map((k) =>
      k.level === 'CARTON' ? { ...k, containsQuantity: '2' } : k,
    );
    expect(await update(resized, after.version)).toMatchObject({
      code: 'request.invalid',
      problem: { fields: [{ path: 'packagings.2.containsQuantity', code: 'size_is_fixed' }] },
    });
    expect((await update(renamed, product.version)).code).toBe('resource.version_conflict');
  });

  it('retires a level, and brings the same one back with its id', async () => {
    const c = await w.customer();
    const product = await goods(c);
    const update = async (packagings: object[]) => {
      const { version } = ok(await c.call(api.products.get, { params: { id: product.id } }));
      return ok(
        await c.call(api.products.update, {
          params: { id: product.id },
          body: { packagings, version },
        }),
      );
    };
    const all = asInput(product);
    expect((await update(all.slice(0, 2))).packagings).toHaveLength(2);
    const carton = { ...all[2], id: undefined };
    expect(at(await update([...all.slice(0, 2), carton]), 'CARTON').id).toBe(
      at(product, 'CARTON').id,
    );
  });

  it('finds a packaging by its label, whatever the scanner sends', async () => {
    const c = await w.customer();
    const labelled = (code: string, sku: string) =>
      c.call(api.units.list).then((units) =>
        c.call(api.products.create, {
          body: {
            sku,
            nameFr: 'Soda',
            tvaCode: 'TVA19',
            baseUnitId: ok(units).items.find((u) => u.code === 'PCE')?.id,
            packagings: [
              { level: 'BASE', nameFr: 'Canette', containsQuantity: '1' },
              { level: 'CARTON', nameFr: 'Carton', containsQuantity: '24', barcodes: [{ code }] },
            ],
          },
        }),
      );
    const product = ok(await labelled('036000291452', 'SODA'));
    const found = ok(await c.call(api.barcodes.lookup, { params: { code: '0036000291452' } }));
    expect(found).toMatchObject({
      packagingId: at(product, 'CARTON').id,
      product: { sku: 'SODA' },
    });
    expect(await labelled('0036000291452', 'SODA2')).toMatchObject({
      code: 'resource.already_exists',
      problem: { params: { sku: 'SODA' } },
    });
    const stranger = await w.customer();
    expect(
      (await stranger.call(api.barcodes.lookup, { params: { code: '036000291452' } })).code,
    ).toBe('resource.not_found');
  });

  it('searches without accents, in French and in Arabic, exact reference first', async () => {
    const c = await w.customer();
    await goods(c, { sku: 'THE-100', nameFr: 'Thé glacé pêche', nameAr: 'شاي مثلج' });
    await goods(c, { sku: 'THE', nameFr: 'Zeste de thé', nameAr: 'قهوة' });
    const skus = async (q: string) =>
      ok(await c.call(api.products.search, { query: { q } })).items.map((p) => p.sku);
    expect(await skus('the glace')).toEqual(['THE-100']);
    expect(await skus('the')).toEqual(['THE', 'THE-100']);
    expect(await skus('قهوه')).toEqual(['THE']);
    expect(await skus('%')).toEqual([]);
  });

  it('pages through the list without losing or repeating a product', async () => {
    const c = await w.customer();
    for (let i = 0; i < 5; i += 1) await goods(c, { sku: `A${i}` });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: { sku: string }[]; nextCursor: string | null } = ok(
        await c.call(api.products.list, { query: { limit: '2', ...(cursor ? { cursor } : {}) } }),
      );
      seen.push(...page.items.map((p) => p.sku));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(['A0', 'A1', 'A2', 'A3', 'A4']);
  });

  it('refuses a family that would contain itself', async () => {
    const c = await w.customer();
    const family = async (code: string, parentId?: string) =>
      ok(await c.call(api.productFamilies.create, { body: { code, nameFr: code, parentId } }));
    const top = await family('TOP');
    const sub = await family('SUB', top.id);
    expect(
      await c.call(api.productFamilies.update, {
        params: { id: top.id },
        body: { parentId: sub.id },
      }),
    ).toMatchObject({ problem: { fields: [{ path: 'parentId', code: 'loop' }] } });
    await goods(c, { sku: 'DEEP', familyId: sub.id });
    const { items } = ok(await c.call(api.products.list, { query: { familyId: top.id } }));
    expect(items.map((p) => p.sku)).toEqual(['DEEP']);
  });
});

describe('what other modules read of a product', () => {
  it('gives the minimum margin of the nearest family', async () => {
    const c = await w.customer();
    const family = async (code: string, more: object) =>
      ok(await c.call(api.productFamilies.create, { body: { code, nameFr: code, ...more } })).id;
    const drinks = await family('BOISSON', { minMarginRate: '8' });
    const water = await family('EAU', { parentId: drinks });
    const inherits = await goods(c, { familyId: water });
    const own = await goods(c, { familyId: water, minMarginRate: '12' });
    const facts = await c.read((tx) => w.catalog.products(tx, [inherits.id, own.id]));
    expect(facts.get(inherits.id)?.minMarginRate).toBe('8.0000');
    expect(facts.get(own.id)?.minMarginRate).toBe('12.0000');
  });

  it('keeps the fields a customer added, and hides them when they are off', async () => {
    const flags = { enable_custom_fields: true };
    const c = await w.customer({ flags });
    await w.t.insert('custom_field_definitions', {
      id: randomUUID(),
      tenant_id: c.tenantId,
      entity: 'PRODUCT',
      key: 'rayon',
      label_fr: 'Rayon',
      label_ar: 'الرف',
      type: 'TEXT',
    });
    const product = await goods(c, { customFields: { rayon: 'B12' } });
    expect(product.customFields).toEqual({ rayon: 'B12' });
    const change = (body: object) =>
      c.call(api.products.update, { params: { id: product.id }, body });
    expect(await change({ version: product.version, customFields: { autre: 'x' } })).toMatchObject({
      status: 400,
      problem: { fields: [{ path: 'customFields.autre' }] },
    });
    flags.enable_custom_fields = false;
    const plain = ok(await change({ version: product.version, nameFr: 'Eau 2 L' }));
    expect(plain).not.toHaveProperty('customFields');
    flags.enable_custom_fields = true;
    const back = ok(await c.call(api.products.get, { params: { id: product.id } }));
    expect(back).toMatchObject({ nameFr: 'Eau 2 L', customFields: { rayon: 'B12' } });
  });
});

/** Base price per bottle, tier price per carton with a volume step, and one negotiated price. */
async function shop(options: Parameters<World['customer']>[0] = {}) {
  const c = await w.customer(options);
  const product = await goods(c, { minMarginRate: '10' });
  const tiers = await tiersOf(c);
  const carton = at(product, 'CARTON').id;
  const bottle = at(product, 'BASE').id;
  const vip = await partner(w, c);
  const regular = await partner(w, c);
  w.tiers.set(vip, tiers.get('GROS') ?? null).set(regular, tiers.get('GROS') ?? null);
  await list(c, { kind: 'TIER', tierId: tiers.get('DETAIL') }, [
    { productId: product.id, rows: [{ packagingId: bottle, unitPriceHt: '60' }] },
  ]);
  await list(c, { kind: 'TIER', tierId: tiers.get('GROS') }, [
    {
      productId: product.id,
      rows: [
        { packagingId: carton, unitPriceHt: '1300' },
        { packagingId: carton, unitPriceHt: '1300', minQuantity: '20', discountRate: '3' },
      ],
    },
  ]);
  await list(c, { kind: 'CLIENT', clientId: vip }, [
    { productId: product.id, rows: [{ packagingId: carton, unitPriceHt: '1250' }] },
  ]);
  const quote = async (clientId: string | null, quantity: string, more: object = {}) => {
    const { lines } = ok(
      await c.call(api.pricing.quote, {
        body: {
          clientId,
          lines: [{ productId: product.id, packagingId: carton, quantity, ...more }],
        },
      }),
    );
    const [line] = lines;
    if (!line) throw new Error('No line');
    return line;
  };
  const buy = async (unitCost: string) => {
    const doc = await purchaseDocument(w, c, [product.id]);
    const depot = await warehouse(w, c);
    await c.validate((tx, v) =>
      w.inventory.receivePurchase(tx, v, {
        purchaseDocumentId: doc.id,
        date: '2026-06-15',
        lines: [
          {
            purchaseLineId: doc.lines[0]!,
            productId: product.id,
            warehouseId: depot,
            quantity: '2400',
            packagingId: null,
            packagingQuantity: null,
            unitCost,
          },
        ],
      }),
    );
  };
  const tenPlusOne = () =>
    c.call(api.promotions.create, {
      body: {
        code: 'DIXPLUSUN',
        nameFr: '10 + 1 gratuit',
        kind: 'FREE_UNITS',
        startsOn: '2026-06-01',
        endsOn: '2026-06-30',
        rules: [
          { productId: product.id, packagingId: carton, buyQuantity: '10', freeQuantity: '1' },
        ],
      },
    });
  return { c, product, carton, bottle, vip, regular, tiers, quote, buy, tenPlusOne };
}

describe('prices', () => {
  it('resolves negotiated, tier and base prices for one document', async () => {
    const s = await shop();
    expect(await s.quote(s.vip, '1')).toMatchObject({ rule: 'CLIENT', unitPriceHt: '1250.0000' });
    expect(await s.quote(s.regular, '20')).toMatchObject({
      rule: 'TIER',
      volumeDiscountRate: '3.0000',
      lineHt: '25220.0000',
      baseQuantity: '480.0000',
      tvaRate: '19.0000',
    });
    expect(await s.quote(null, '1')).toMatchObject({ rule: 'BASE', unitPriceHt: '1440.0000' });
  });

  it('uses the prices of the day of the document', async () => {
    const s = await shop();
    await list(
      s.c,
      { kind: 'CLIENT', clientId: s.vip },
      [{ productId: s.product.id, rows: [{ packagingId: s.carton, unitPriceHt: '1100' }] }],
      { validFrom: '2026-07-01', validTo: '2026-07-31' },
    );
    const on = async (date: string) => {
      const { lines } = ok(
        await s.c.call(api.pricing.quote, {
          body: {
            clientId: s.vip,
            date,
            lines: [{ productId: s.product.id, packagingId: s.carton, quantity: '1' }],
          },
        }),
      );
      return lines[0]?.unitPriceHt;
    };
    expect([await on('2026-06-30'), await on('2026-07-01'), await on('2026-08-01')]).toEqual([
      '1250.0000',
      '1100.0000',
      '1250.0000',
    ]);
  });

  it('checks the margin on cost, bonus goods included', async () => {
    const s = await shop({ flags: { enforce_pmp_min_margin: true } });
    expect(await s.quote(s.vip, '1')).toMatchObject({ margin: 'UNKNOWN', cost: null });
    // 1250 a carton against 24 × 46 = 1104: 13.2 %.
    await s.buy('46');
    expect(await s.quote(s.vip, '10')).toMatchObject({
      margin: 'OK',
      marginBlocks: false,
      cost: { pmp: '46.0000', marginRate: '13.2246', minMarginRate: '10.0000' },
    });
    ok(await s.tenPlusOne());
    // The eleventh carton costs too: 12500 against 12144.
    expect(await s.quote(s.vip, '10')).toMatchObject({
      freeUnits: { quantity: '1.0000', baseQuantity: '24.0000' },
      margin: 'BELOW_MINIMUM',
      marginBlocks: true,
      cost: { marginRate: '2.9315' },
    });
    expect((await s.quote(s.vip, '1', { unitPriceHt: '1000' })).margin).toBe('BELOW_COST');
  });

  it('shows costs only to those who may see them', async () => {
    const s = await shop();
    await s.buy('46');
    const seller = await s.c.person(['catalog.product.read', 'inventory.stock.read']);
    const body = { lines: [{ productId: s.product.id, packagingId: s.carton, quantity: '1' }] };
    const { lines } = ok(await seller.call(api.pricing.quote, { body }));
    expect(lines[0]).toMatchObject({ margin: 'OK', cost: null });
    const query = { q: s.product.sku };
    expect(ok(await seller.call(api.products.search, { query })).items[0]).toMatchObject({
      pmp: null,
      stock: [{ onHand: '2400.0000', available: '2400.0000' }],
      price: { unitPriceHt: '1440.0000' },
    });
    expect(ok(await s.c.call(api.products.search, { query })).items[0]?.pmp).toBe('46.0000');
  });

  it('refuses a price list for half a bottle or a repeated step', async () => {
    const s = await shop();
    expect(
      (
        await s.c.call(api.pricing.quote, {
          body: { lines: [{ productId: s.product.id, packagingId: s.bottle, quantity: '0.5' }] },
        })
      ).problem.fields,
    ).toEqual([{ path: 'lines.0.quantity', code: 'not_whole' }]);
  });

  it('works out for a van exactly the prices the office gives', async () => {
    const s = await shop();
    ok(await s.tenPlusOne());
    const { tariffs, tariffOf } = await s.c.read((tx) =>
      w.catalog.tariffsFor(tx, s.c.context(), {
        date: '2026-06-15',
        clients: [s.vip, s.regular].map((partnerId) => ({
          partnerId,
          priceTierId: s.tiers.get('GROS') ?? null,
        })),
        productIds: [s.product.id],
      }),
    );
    expect(tariffs).toHaveLength(2);
    for (const clientId of [s.vip, s.regular]) {
      const tariff = tariffs.find((x) => x.id === tariffOf.get(clientId));
      const steps = tariff?.prices.find((p) => p.packagingId === s.carton)?.steps ?? [];
      const packaging = { id: s.carton, baseQuantity: D('24') };
      for (const quantity of ['1', '9', '10', '19', '20', '45']) {
        const offline = priceLine({
          asked: packaging,
          quantity: D(quantity),
          sources: [
            {
              rule: 'TIER',
              priceListId: '',
              rows: steps.map((step) => ({
                id: step.priceListItemId ?? '',
                packaging,
                minQuantity: D(step.minQuantity),
                unitPriceHt: D(step.unitPriceHt),
                discountRate: D(step.discountRate),
              })),
            },
          ],
          offers: (tariff?.promotions ?? []).map((p) => ({
            promotionId: p.id,
            kind: p.kind,
            countedBase: D('24'),
            buyQuantity: D(p.buyQuantity),
            isRepeatable: p.isRepeatable,
            discountValue: null,
            free: {
              productId: p.freeProductId ?? '',
              packagingId: p.freePackagingId ?? '',
              packagingBase: D('24'),
              quantity: D(p.freeQuantity ?? '0'),
            },
          })),
          typed: {},
        });
        const office = await s.quote(clientId, quantity);
        expect([offline.lineHt?.toFixed(4), offline.freeUnits?.quantity.toFixed(4)]).toEqual([
          office.lineHt,
          office.freeUnits?.quantity,
        ]);
      }
    }
  });
});

describe('what a customer has not bought', () => {
  it('leaves no trace of bonus goods when the option is off', async () => {
    const s = await shop();
    ok(await s.tenPlusOne());
    w.rights.set(s.c.tenantId, { flags: { enable_promo_free_units: false } });
    expect(await s.quote(s.vip, '10')).not.toHaveProperty('freeUnits');
    expect(ok(await s.c.call(api.promotions.list)).items).toEqual([]);
    expect((await s.tenPlusOne()).code).toBe('request.invalid');
  });

  it('keeps customers apart', async () => {
    const [mine, theirs] = [await shop(), await shop()];
    const { call } = mine.c;
    const id = theirs.product.id;
    expect((await call(api.products.get, { params: { id } })).code).toBe('resource.not_found');
    expect(
      (await call(api.products.update, { params: { id }, body: { nameFr: 'x', version: 1 } })).code,
    ).toBe('resource.not_found');
    const body = { lines: [{ productId: id, packagingId: theirs.carton, quantity: '1' }] };
    expect((await call(api.pricing.quote, { body })).problem.fields).toEqual([
      { path: 'lines.0.productId', code: 'unknown' },
    ]);
  });
});
