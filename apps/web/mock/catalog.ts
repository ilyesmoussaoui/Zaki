import { api, type BodyOf } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { compare, multiply, quotient, round, subtract, isNegative } from '../src/decimal.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import {
  CLIENTS,
  FAMILIES,
  PRODUCTS,
  TIERS,
  TODAY,
  TVA,
  UNITS,
  WAREHOUSES,
  type SampleProduct,
} from './world.js';

/** Dearer the further the tier is from the first. */
const TIER_FACTOR = ['0.97', '1', '1.04', '1.12'];

export const defaultPack = (product: SampleProduct): api.Packaging =>
  found(product.packagings.find((item) => item.isSalesDefault) ?? product.packagings[0]);
export const packOf = (product: SampleProduct, id?: string): api.Packaging =>
  id ? found(product.packagings.find((item) => item.id === id)) : defaultPack(product);
export const productOf = (id: string): SampleProduct =>
  found(PRODUCTS.find((item) => item.id === id));

export function priceFor(
  product: SampleProduct,
  pack: api.Packaging,
  clientId?: string | null,
): string {
  const tier = CLIENTS.find((item) => item.id === clientId)?.priceTierId;
  const position = Math.max(
    0,
    TIERS.findIndex((item) => item.id === tier),
  );
  const factor = tier ? (TIER_FACTOR[position] ?? '1') : '1';
  const one = quotient(
    multiply(multiply(product.price, factor), pack.baseQuantity),
    defaultPack(product).baseQuantity,
  );
  return round(one, 2);
}

/** Buy ten cartons of wafers, get one. */
export const PROMO_ID = uuid();
export const promoFor = (product: SampleProduct, pack: api.Packaging, quantity: string) =>
  product.sku === 'GAU-0090' && pack.level === 'CARTON'
    ? String(BigInt(quantity.split('.')[0] ?? '0') / 10n)
    : '0';

export const marginOf = (product: SampleProduct, pack: api.Packaging, net: string) => {
  const cost = multiply(product.pmp, pack.baseQuantity);
  const rate = quotient(multiply(subtract(net, cost), '100'), cost);
  const status: api.MarginStatus = isNegative(rate)
    ? 'BELOW_COST'
    : compare(rate, '8') < 0
      ? 'BELOW_MINIMUM'
      : 'OK';
  return { rate: round(rate, 2), status };
};

const plainProduct = ({ pmp: _pmp, price: _price, stock: _stock, ...rest }: SampleProduct) => rest;

const hit = (product: SampleProduct, clientId?: string): api.ProductHit => {
  const pack = defaultPack(product);
  return {
    ...plainProduct(product),
    stock: product.stock
      .filter((item) => compare(item.onHand, '0') !== 0)
      .map((item) => ({ ...item, available: subtract(item.onHand, item.reserved) })),
    price: {
      packagingId: pack.id,
      unitPriceHt: priceFor(product, pack, clientId),
      discountRate: '0',
      rule: clientId ? 'TIER' : 'BASE',
    },
    pmp: product.pmp,
  };
};

const packsFrom = (input: BodyOf<typeof api.products.create>['packagings']): api.Packaging[] => {
  let held = '1';
  let below: string | null = null;
  return input.map((level) => {
    held = multiply(held, level.containsQuantity);
    const id = level.id ?? uuid();
    const pack: api.Packaging = {
      id,
      level: level.level,
      nameFr: level.nameFr,
      nameAr: level.nameAr ?? null,
      containsId: below,
      containsQuantity: level.containsQuantity,
      baseQuantity: held,
      grossWeightKg: level.grossWeightKg ?? null,
      volumeM3: level.volumeM3 ?? null,
      isSalesDefault: level.isSalesDefault ?? false,
      isPurchaseDefault: level.isPurchaseDefault ?? false,
      barcodes: (level.barcodes ?? []).map((item) => ({
        code: item.code,
        type: item.type ?? 'EAN13',
        isPrimary: item.isPrimary ?? false,
      })),
    };
    below = id;
    return pack;
  });
};

const BRANDS = [
  { id: uuid(), name: 'Aïn Zaâtout' },
  { id: uuid(), name: 'El Baraka' },
];
interface SampleList extends api.PriceListSummary {
  rows: Omit<
    api.PriceListItem,
    'sku' | 'nameFr' | 'nameAr' | 'packagingNameFr' | 'packagingNameAr'
  >[];
}
const PRICE_LISTS: SampleList[] = TIERS.map((tier, index) => ({
  id: uuid(),
  code: tier.code,
  name: `Tarif ${tier.nameFr.toLowerCase()} ${TODAY.slice(0, 4)}`,
  kind: 'TIER',
  tierId: tier.id,
  clientId: null,
  validFrom: `${TODAY.slice(0, 4)}-01-01`,
  validTo: null,
  isActive: true,
  itemCount: 0,
  version: 1,
  rows: PRODUCTS.map((product) => ({
    id: uuid(),
    productId: product.id,
    packagingId: defaultPack(product).id,
    minQuantity: '1',
    unitPriceHt: round(multiply(product.price, TIER_FACTOR[index] ?? '1'), 2),
    discountRate: '0',
  })),
}));
const special = PRODUCTS[0];
if (special) {
  PRICE_LISTS.push({
    id: uuid(),
    code: 'C00002',
    name: 'Prix négociés Mitidja',
    kind: 'CLIENT',
    tierId: null,
    clientId: CLIENTS[1]?.id ?? null,
    validFrom: `${TODAY.slice(0, 4)}-06-01`,
    validTo: `${TODAY.slice(0, 4)}-12-31`,
    isActive: true,
    itemCount: 0,
    version: 1,
    rows: [
      ['1', '0'],
      ['50', '2'],
      ['100', '3.5'],
    ].map(([minQuantity = '1', discountRate = '0']) => ({
      id: uuid(),
      productId: special.id,
      packagingId: defaultPack(special).id,
      minQuantity,
      unitPriceHt: special.price,
      discountRate,
    })),
  });
}
const listOf = (id: string) => found(PRICE_LISTS.find((item) => item.id === id));
const listSummary = ({ rows, ...item }: SampleList): api.PriceListSummary => ({
  ...item,
  itemCount: rows.length,
});

type Rule = api.Promotion['rules'][number];
const ruleFrom = (rule: BodyOf<typeof api.promotions.create>['rules'][number]): Rule => ({
  id: uuid(),
  productId: null,
  familyId: null,
  packagingId: null,
  freeProductId: null,
  freePackagingId: null,
  freeQuantity: null,
  discountValue: null,
  isRepeatable: true,
  buyQuantity: rule.buyQuantity,
  ...(Object.fromEntries(
    Object.entries(rule).filter(([, value]) => value !== undefined),
  ) as Partial<Rule>),
});
const wafers = PRODUCTS.find(({ sku }) => sku === 'GAU-0090');
const PROMOTIONS: api.Promotion[] = [
  {
    id: PROMO_ID,
    code: 'GAUF-10-1',
    nameFr: 'Gaufrettes : 10 cartons achetés, 1 offert',
    nameAr: 'غوفريت: 10 كراتين + 1 مجاني',
    kind: 'FREE_UNITS',
    tierId: null,
    clientId: null,
    startsOn: `${TODAY.slice(0, 4)}-12-01`,
    endsOn: null,
    isActive: true,
    rules: [
      ruleFrom({
        productId: wafers?.id ?? null,
        packagingId: wafers ? defaultPack(wafers).id : null,
        buyQuantity: '10',
        freeQuantity: '1',
      }),
    ],
    version: 1,
  },
];

export const catalog: MockArea = () => [
  route(api.units.list, () => ({ items: UNITS })),
  route(api.productFamilies.list, () => ({ items: FAMILIES })),
  route(api.brands.list, () => ({ items: BRANDS })),
  route(api.priceTiers.list, () => ({ items: TIERS })),
  route(api.warehouses.list, () => ({ items: WAREHOUSES })),
  // Before `:id`, which would match the word too.
  route(api.products.search, ({ query }) => {
    const exact = PRODUCTS.filter(
      (item) =>
        item.sku.toLowerCase() === query.q.toLowerCase() ||
        item.packagings.some((pack) => pack.barcodes.some(({ code }) => code === query.q)),
    );
    const others = PRODUCTS.filter(
      (item) =>
        !exact.includes(item) &&
        item.status === 'ACTIVE' &&
        matches(query.q, item.sku, item.nameFr, item.nameAr),
    );
    return {
      items: [...exact, ...others].slice(0, query.limit).map((item) => hit(item, query.clientId)),
    };
  }),
  route(api.barcodes.lookup, ({ params, query }) => {
    for (const item of PRODUCTS) {
      const pack = item.packagings.find(({ barcodes }) =>
        barcodes.some(({ code }) => code === params.code),
      );
      if (pack) return { packagingId: pack.id, product: hit(item, query?.clientId) };
    }
    throw new MockProblem('resource.not_found');
  }),
  route(api.products.list, ({ query }) =>
    page(
      PRODUCTS.filter(
        (item) =>
          matches(
            query.q,
            item.sku,
            item.nameFr,
            item.nameAr,
            ...item.packagings.flatMap(({ barcodes }) => barcodes.map(({ code }) => code)),
          ) &&
          (query.status ? item.status === query.status : item.status !== 'ARCHIVED') &&
          (!query.familyId || item.familyId === query.familyId),
      ).map(plainProduct),
    ),
  ),
  route(api.units.create, ({ body }) => {
    const created = { id: uuid(), ...body, allowsDecimals: body.allowsDecimals ?? false };
    UNITS.push(created);
    return created;
  }),
  route(api.productFamilies.create, ({ body }) => {
    const created: api.ProductFamily = {
      id: uuid(),
      code: body.code,
      nameFr: body.nameFr,
      nameAr: body.nameAr ?? null,
      parentId: body.parentId ?? null,
      minMarginRate: body.minMarginRate ?? null,
    };
    FAMILIES.push(created);
    return created;
  }),
  route(api.productFamilies.update, ({ params, body }) =>
    Object.assign(found(FAMILIES.find(({ id }) => id === params.id)), body),
  ),
  route(api.brands.create, ({ body }) => {
    const created = { id: uuid(), name: body.name };
    BRANDS.push(created);
    return created;
  }),
  route(api.products.create, ({ body }) => {
    const created: SampleProduct = {
      id: uuid(),
      sku: body.sku,
      kind: body.kind ?? 'GOODS',
      nameFr: body.nameFr,
      nameAr: body.nameAr ?? null,
      status: 'ACTIVE',
      tvaCode: body.tvaCode,
      tvaRate: TVA[body.tvaCode] ?? null,
      unit: found(UNITS.find(({ id }) => id === body.baseUnitId)),
      packagings: packsFrom(body.packagings),
      familyId: body.familyId ?? null,
      brandId: body.brandId ?? null,
      shelfLifeDays: body.shelfLifeDays ?? null,
      minMarginRate: body.minMarginRate ?? null,
      minStock: body.minStock ?? '0',
      maxStock: body.maxStock ?? null,
      hsCode: body.hsCode ?? null,
      originCountry: body.originCountry ?? null,
      tracksLots: body.tracksLots ?? false,
      version: 1,
      pmp: '0',
      price: '0',
      stock: [],
    };
    PRODUCTS.push(created);
    return plainProduct(created);
  }),
  route(api.products.update, ({ params, body }) => {
    const product = productOf(params.id);
    if (product.version !== body.version) throw new MockProblem('resource.version_conflict');
    const { packagings, baseUnitId, ...changes } = body;
    Object.assign(product, changes, {
      version: product.version + 1,
      tvaRate: TVA[body.tvaCode ?? product.tvaCode] ?? null,
      ...(packagings ? { packagings: packsFrom(packagings) } : {}),
      ...(baseUnitId ? { unit: found(UNITS.find(({ id }) => id === baseUnitId)) } : {}),
    });
    return plainProduct(product);
  }),
  route(api.products.setStatus, ({ params, body }) => {
    const product = productOf(params.id);
    return plainProduct(
      Object.assign(product, { status: body.status, version: product.version + 1 }),
    );
  }),
  route(api.priceTiers.create, ({ body }) => {
    const created = { id: uuid(), ...body };
    TIERS.push(created);
    return created;
  }),
  route(api.priceTiers.update, ({ params, body }) =>
    Object.assign(found(TIERS.find(({ id }) => id === params.id)), body),
  ),
  route(api.priceLists.list, ({ query }) =>
    page(
      PRICE_LISTS.filter(
        (item) =>
          matches(query.q, item.code, item.name) &&
          (!query.kind || item.kind === query.kind) &&
          (!query.clientId || item.clientId === query.clientId),
      ).map(listSummary),
    ),
  ),
  route(api.priceLists.get, ({ params }) => listSummary(listOf(params.id))),
  route(api.priceLists.create, ({ body }) => {
    const created: SampleList = {
      id: uuid(),
      code: body.code,
      name: body.name,
      kind: body.target.kind,
      tierId: body.target.kind === 'TIER' ? body.target.tierId : null,
      clientId: body.target.kind === 'CLIENT' ? body.target.clientId : null,
      validFrom: body.validFrom,
      validTo: body.validTo ?? null,
      isActive: true,
      itemCount: 0,
      version: 1,
      rows: [],
    };
    PRICE_LISTS.push(created);
    return listSummary(created);
  }),
  route(api.priceLists.update, ({ params, body }) => {
    const item = listOf(params.id);
    return listSummary(Object.assign(item, body, { version: item.version + 1 }));
  }),
  route(api.priceLists.items, ({ params, query }) =>
    page(
      listOf(params.id)
        .rows.map((row): api.PriceListItem => {
          const product = productOf(row.productId);
          const pack = packOf(product, row.packagingId);
          return {
            ...row,
            sku: product.sku,
            nameFr: product.nameFr,
            nameAr: product.nameAr,
            packagingNameFr: pack.nameFr,
            packagingNameAr: pack.nameAr,
          };
        })
        .filter((row) => matches(query.q, row.sku, row.nameFr, row.nameAr)),
    ),
  ),
  route(api.priceLists.saveItems, ({ params, body }) => {
    const item = listOf(params.id);
    if (item.version !== body.version) throw new MockProblem('resource.version_conflict');
    for (const { productId, rows } of body.products) {
      item.rows = [
        ...item.rows.filter((row) => row.productId !== productId),
        ...rows.map((row) => ({
          id: uuid(),
          productId,
          packagingId: row.packagingId,
          minQuantity: row.minQuantity ?? '1',
          unitPriceHt: row.unitPriceHt,
          discountRate: row.discountRate ?? '0',
        })),
      ];
    }
    item.version += 1;
    return listSummary(item);
  }),
  route(api.promotions.list, () => page(PROMOTIONS)),
  route(api.promotions.create, ({ body }) => {
    const created: api.Promotion = {
      id: uuid(),
      code: body.code,
      nameFr: body.nameFr,
      nameAr: body.nameAr ?? null,
      kind: body.kind,
      tierId: body.tierId ?? null,
      clientId: body.clientId ?? null,
      startsOn: body.startsOn,
      endsOn: body.endsOn ?? null,
      isActive: true,
      rules: body.rules.map(ruleFrom),
      version: 1,
    };
    PROMOTIONS.unshift(created);
    return created;
  }),
  route(api.promotions.update, ({ params, body }) => {
    const item = found(PROMOTIONS.find(({ id }) => id === params.id));
    const { rules, ...changes } = body;
    return Object.assign(item, changes, {
      version: item.version + 1,
      ...(rules ? { rules: rules.map(ruleFrom) } : {}),
    });
  }),
  route(api.products.get, ({ params }) => plainProduct(productOf(params.id))),
  route(api.pricing.quote, ({ body }) => ({
    lines: body.lines.map((line, index) => {
      const product = productOf(line.productId);
      const pack = packOf(product, line.packagingId);
      const unitPriceHt = line.unitPriceHt ?? priceFor(product, pack, body.clientId);
      const discountRate = line.discountRate ?? '0';
      const net = multiply(unitPriceHt, subtract('1', quotient(discountRate, '100')));
      const margin = marginOf(product, pack, net);
      const free = promoFor(product, pack, line.quantity);
      return {
        index,
        productId: product.id,
        packagingId: pack.id,
        quantity: line.quantity,
        baseQuantity: multiply(line.quantity, pack.baseQuantity),
        unitPriceHt,
        rule: line.unitPriceHt ? ('OVERRIDE' as const) : ('TIER' as const),
        priceListId: null,
        discountRate,
        volumeDiscountRate: '0',
        promotionId: free === '0' ? null : PROMO_ID,
        lineHt: round(multiply(net, line.quantity), 2),
        tvaCode: product.tvaCode,
        tvaRate: product.tvaRate,
        freeUnits:
          free === '0'
            ? null
            : {
                promotionId: PROMO_ID,
                productId: product.id,
                packagingId: pack.id,
                quantity: free,
                baseQuantity: multiply(free, pack.baseQuantity),
              },
        margin: margin.status,
        marginBlocks: false,
        cost: { pmp: product.pmp, marginRate: margin.rate, minMarginRate: '8' },
      };
    }),
  })),
];
