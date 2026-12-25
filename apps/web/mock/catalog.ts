import { api } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { compare, multiply, quotient, round, subtract, isNegative } from '../src/decimal.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import {
  CLIENTS,
  FAMILIES,
  PRODUCTS,
  TIERS,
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

export const catalog: MockArea = () => [
  route(api.units.list, () => ({ items: UNITS })),
  route(api.productFamilies.list, () => ({ items: FAMILIES })),
  route(api.brands.list, () => ({ items: [] })),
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
