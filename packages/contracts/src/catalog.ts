import { z } from 'zod';
import { customFieldsInput, customFieldsOutput } from './custom-fields.js';
import { endpoint } from './endpoint.js';
import { gated } from './gating.js';
import {
  fiscalDate,
  idParams,
  pageOf,
  pageQuery,
  positiveDecimalString,
  rateString,
  uuid,
  version,
} from './primitives.js';

/**
 * Catalogue, nested packaging (colisage), barcodes, price lists, promotions and price quotes.
 * Quantities are strings. "Base unit" is the unit stock is kept in: the piece, the kilo, the litre.
 */
const readProducts = { audience: 'tenant', permission: 'catalog.product.read' } as const;
const manageProducts = { audience: 'tenant', permission: 'catalog.product.manage' } as const;
const readPrices = { audience: 'tenant', permission: 'catalog.price.read' } as const;
const managePrices = { audience: 'tenant', permission: 'catalog.price.manage' } as const;

const name = z.string().trim().min(1).max(240);
const shortName = z.string().trim().min(1).max(80);
const label = z.string().trim().min(1).max(160);
const code = (max: number) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._/-]*$/)
    .max(max);
/** Up to 8 decimals: a pack may hold 0.33333333 of the unit above. */
export const factorString = z.string().regex(/^\d{1,10}(\.\d{1,8})?$/, 'factor');
/** An amount in dinars that may be below zero, such as a margin. */
const signedRate = z.string().regex(/^-?\d{1,14}(\.\d{1,4})?$/, 'rate');

// Units, families, brands --------------------------------------------------------------

export const unitDimension = z.enum(['COUNT', 'WEIGHT', 'VOLUME', 'LENGTH']);
export const unit = z.object({
  id: uuid,
  /** PCE, KG, L */
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string(),
  dimension: unitDimension,
  /** False: a quantity in base units must be a whole number. */
  allowsDecimals: z.boolean(),
});
export type Unit = z.infer<typeof unit>;

export const units = {
  list: endpoint({
    id: 'units.list',
    method: 'GET',
    path: '/api/v1/units',
    access: readProducts,
    response: z.object({ items: z.array(unit) }),
  }),
  create: endpoint({
    id: 'units.create',
    method: 'POST',
    path: '/api/v1/units',
    access: manageProducts,
    body: z.object({
      code: code(12),
      nameFr: shortName,
      nameAr: shortName,
      dimension: unitDimension,
      allowsDecimals: z.boolean().default(false),
    }),
    response: unit,
    status: 201,
    idempotent: true,
  }),
};

export const productFamily = z.object({
  id: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  parentId: uuid.nullable(),
  /** Percent of cost. Products without their own rate use the nearest family that has one. */
  minMarginRate: z.string().nullable(),
});
export type ProductFamily = z.infer<typeof productFamily>;
const familyInput = z.object({
  code: code(30),
  nameFr: label,
  nameAr: label.nullable().optional(),
  parentId: uuid.nullable().optional(),
  minMarginRate: rateString.nullable().optional(),
});
export const productFamilies = {
  /** The whole tree, flat, parents before children. */
  list: endpoint({
    id: 'productFamilies.list',
    method: 'GET',
    path: '/api/v1/product-families',
    access: readProducts,
    response: z.object({ items: z.array(productFamily) }),
  }),
  create: endpoint({
    id: 'productFamilies.create',
    method: 'POST',
    path: '/api/v1/product-families',
    access: manageProducts,
    body: familyInput,
    response: productFamily,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'productFamilies.update',
    method: 'PATCH',
    path: '/api/v1/product-families/:id',
    access: manageProducts,
    params: idParams,
    body: familyInput.partial(),
    response: productFamily,
  }),
};

export const brand = z.object({ id: uuid, name: z.string() });
export const brands = {
  list: endpoint({
    id: 'brands.list',
    method: 'GET',
    path: '/api/v1/brands',
    access: readProducts,
    response: z.object({ items: z.array(brand) }),
  }),
  create: endpoint({
    id: 'brands.create',
    method: 'POST',
    path: '/api/v1/brands',
    access: manageProducts,
    body: z.object({ name: label }),
    response: brand,
    status: 201,
    idempotent: true,
  }),
};

// Products and packaging ---------------------------------------------------------------

export const packagingLevel = z.enum(['BASE', 'INNER', 'CARTON', 'PALLET']);
export type PackagingLevel = z.infer<typeof packagingLevel>;
export const barcodeType = z.enum([
  'EAN13',
  'EAN8',
  'UPCA',
  'CODE128',
  'ITF14',
  'GS1_128',
  'QR',
  'INTERNAL',
]);
export const barcode = z.object({ code: z.string(), type: barcodeType, isPrimary: z.boolean() });

export const packaging = z.object({
  id: uuid,
  level: packagingLevel,
  /** Pièce, Fardeau, Carton, Palette */
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  /** The level inside this one, and how many of it. Null for the base unit. */
  containsId: uuid.nullable(),
  containsQuantity: factorString,
  /** How many base units one of these holds. The only figure used in conversions. */
  baseQuantity: factorString,
  grossWeightKg: z.string().nullable(),
  volumeM3: z.string().nullable(),
  isSalesDefault: z.boolean(),
  isPurchaseDefault: z.boolean(),
  barcodes: z.array(barcode),
});
export type Packaging = z.infer<typeof packaging>;

/**
 * One level. Levels are listed from the base unit upwards, and each one contains the previous
 * one. The base unit always holds 1. The server works out `baseQuantity`.
 */
export const packagingInput = z.object({
  /**
   * Set to keep an existing level. Its size in base units can no longer change, because prices
   * and documents refer to it: leave the level out and send a new one instead.
   */
  id: uuid.optional(),
  level: packagingLevel,
  nameFr: shortName,
  nameAr: shortName.nullable().optional(),
  containsQuantity: factorString,
  grossWeightKg: positiveDecimalString.nullable().optional(),
  volumeM3: positiveDecimalString.nullable().optional(),
  isSalesDefault: z.boolean().default(false),
  isPurchaseDefault: z.boolean().default(false),
  barcodes: z
    .array(
      z.object({
        code: z
          .string()
          .trim()
          .regex(/^[\x21-\x7e]{1,80}$/),
        /** Worked out from the digits when left out. */
        type: barcodeType.optional(),
        isPrimary: z.boolean().default(false),
      }),
    )
    .max(20)
    .default([]),
});

export const productStatus = z.enum(['ACTIVE', 'BLOCKED', 'ARCHIVED']);
const productBase = z.object({
  id: uuid,
  /** The reference the customer's staff type. */
  sku: z.string(),
  kind: z.enum(['GOODS', 'SERVICE']),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  status: productStatus,
  /** TVA19, TVA9, EXO. */
  tvaCode: z.string(),
  /** Percent today. Null when no legal ruleset is published for today. */
  tvaRate: rateString.nullable(),
  unit: unit.pick({ id: true, code: true, nameFr: true, nameAr: true, allowsDecimals: true }),
  packagings: z.array(packaging),
});
export const product = productBase.extend({
  familyId: uuid.nullable(),
  brandId: uuid.nullable(),
  shelfLifeDays: z.int().nullable(),
  minMarginRate: z.string().nullable(),
  minStock: z.string(),
  maxStock: z.string().nullable(),
  hsCode: z.string().nullable(),
  originCountry: z.string().nullable(),
  tracksLots: gated(z.boolean(), { module: 'batch_fefo' }),
  customFields: customFieldsOutput,
  version,
});
export type Product = z.infer<typeof product>;

const productInput = z.object({
  sku: code(60),
  kind: z.enum(['GOODS', 'SERVICE']),
  nameFr: name,
  nameAr: name.nullable().optional(),
  familyId: uuid.nullable().optional(),
  brandId: uuid.nullable().optional(),
  baseUnitId: uuid,
  tvaCode: z.string().trim().max(20),
  shelfLifeDays: z.int().positive().max(20_000).nullable().optional(),
  minMarginRate: rateString.nullable().optional(),
  minStock: positiveDecimalString.optional(),
  maxStock: positiveDecimalString.nullable().optional(),
  hsCode: z.string().trim().max(20).nullable().optional(),
  originCountry: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  tracksLots: gated(z.boolean().optional(), { module: 'batch_fefo' }),
  customFields: customFieldsInput,
});
const packagingsInput = z.array(packagingInput).min(1).max(12);

/** What a price came from, in the order they are tried. */
export const priceRule = z.enum(['OVERRIDE', 'CLIENT', 'TIER', 'BASE', 'NONE']);
export type PriceRule = z.infer<typeof priceRule>;

/** One row of the F2 list. */
export const productHit = productBase.extend({
  /** Per warehouse the user may see, in base units. Warehouses without stock are left out. */
  stock: z.array(
    z.object({
      warehouseId: uuid,
      onHand: z.string(),
      reserved: z.string(),
      /** On hand less reserved. Below zero when more was promised than is there. */
      available: z.string(),
    }),
  ),
  /** For one unit of the default sales packaging. Null when no price list covers it. */
  price: z
    .object({
      packagingId: uuid,
      unitPriceHt: z.string(),
      discountRate: z.string(),
      rule: priceRule,
    })
    .nullable(),
  /** Average cost of one base unit. Null without `inventory.cost.read`. */
  pmp: z.string().nullable(),
});
export type ProductHit = z.infer<typeof productHit>;

export const products = {
  list: endpoint({
    id: 'products.list',
    method: 'GET',
    path: '/api/v1/products',
    access: readProducts,
    query: pageQuery.extend({
      familyId: uuid.optional(),
      brandId: uuid.optional(),
      status: productStatus.optional(),
    }),
    response: pageOf(product),
  }),
  /**
   * For the F2 list while the user types: at most 20 active products. Finds by barcode,
   * reference, French or Arabic name. An exact reference or barcode comes first.
   */
  search: endpoint({
    id: 'products.search',
    method: 'GET',
    path: '/api/v1/products/search',
    access: readProducts,
    query: z.object({
      q: z.string().trim().min(1).max(120),
      /** Prices for this client. Without it, base prices. */
      clientId: uuid.optional(),
      limit: z.coerce.number().int().min(1).max(20).default(20),
    }),
    response: z.object({ items: z.array(productHit) }),
  }),
  get: endpoint({
    id: 'products.get',
    method: 'GET',
    path: '/api/v1/products/:id',
    access: readProducts,
    params: idParams,
    response: product,
  }),
  create: endpoint({
    id: 'products.create',
    method: 'POST',
    path: '/api/v1/products',
    access: manageProducts,
    body: productInput.extend({
      kind: productInput.shape.kind.default('GOODS'),
      packagings: packagingsInput,
    }),
    response: product,
    status: 201,
    idempotent: true,
  }),
  /**
   * `packagings`, when sent, is the complete new set. A level left out is retired. The kind and
   * the base unit never change: stock already recorded would mean something else.
   */
  update: endpoint({
    id: 'products.update',
    method: 'PATCH',
    path: '/api/v1/products/:id',
    access: manageProducts,
    params: idParams,
    body: productInput
      .omit({ kind: true, baseUnitId: true })
      .partial()
      .extend({ packagings: packagingsInput.optional(), version }),
    response: product,
  }),
  /** Blocked: no longer sold or bought, still counted. Archived: also hidden from lists. */
  setStatus: endpoint({
    id: 'products.setStatus',
    method: 'POST',
    path: '/api/v1/products/:id/status',
    access: manageProducts,
    params: idParams,
    body: z.object({ status: productStatus, version }),
    response: product,
  }),
};

export const barcodes = {
  /** One scan. Answers with the packaging that carries the code, so a carton adds a carton. */
  lookup: endpoint({
    id: 'barcodes.lookup',
    method: 'GET',
    path: '/api/v1/barcodes/:code',
    access: readProducts,
    params: z.strictObject({ code: z.string().min(1).max(80) }),
    query: z.object({ clientId: uuid.optional() }),
    response: z.object({ packagingId: uuid, product: productHit }),
  }),
};

// Price tiers and lists ----------------------------------------------------------------

export const priceTier = z.object({
  id: uuid,
  /** SUPER_GROS, GROS, DEMI_GROS, DETAIL, or the customer's own. */
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string(),
  /** Rising. The last one is the base price, used when nothing else applies. */
  position: z.int(),
});
export type PriceTier = z.infer<typeof priceTier>;
const tierInput = z.object({
  code: code(30),
  nameFr: shortName,
  nameAr: shortName,
  position: z.int().min(1).max(1000),
});
export const priceTiers = {
  list: endpoint({
    id: 'priceTiers.list',
    method: 'GET',
    path: '/api/v1/price-tiers',
    access: readPrices,
    response: z.object({ items: z.array(priceTier) }),
  }),
  create: endpoint({
    id: 'priceTiers.create',
    method: 'POST',
    path: '/api/v1/price-tiers',
    access: managePrices,
    body: tierInput,
    response: priceTier,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'priceTiers.update',
    method: 'PATCH',
    path: '/api/v1/price-tiers/:id',
    access: managePrices,
    params: idParams,
    body: tierInput.omit({ code: true }).partial(),
    response: priceTier,
  }),
};

export const priceListKind = z.enum(['TIER', 'CLIENT']);
export const priceListSummary = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  kind: priceListKind,
  /** Set for a tier grid. */
  tierId: uuid.nullable(),
  /** Set for prices negotiated with one client. */
  clientId: uuid.nullable(),
  validFrom: fiscalDate,
  validTo: fiscalDate.nullable(),
  isActive: z.boolean(),
  itemCount: z.int(),
  version,
});
export type PriceListSummary = z.infer<typeof priceListSummary>;

/** Several rows for one packaging with a rising `minQuantity` make a volume discount. */
export const priceListItem = z.object({
  id: uuid,
  productId: uuid,
  sku: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  packagingId: uuid,
  packagingNameFr: z.string(),
  packagingNameAr: z.string().nullable(),
  /** In this packaging. */
  minQuantity: z.string(),
  /** For one unit of this packaging. Other packagings are converted from it. */
  unitPriceHt: z.string(),
  discountRate: z.string(),
});
export type PriceListItem = z.infer<typeof priceListItem>;
const priceListInput = z.object({
  code: code(40),
  name: label,
  validFrom: fiscalDate,
  validTo: fiscalDate.nullable().optional(),
});

export const priceLists = {
  list: endpoint({
    id: 'priceLists.list',
    method: 'GET',
    path: '/api/v1/price-lists',
    access: readPrices,
    query: pageQuery.extend({ kind: priceListKind.optional(), clientId: uuid.optional() }),
    response: pageOf(priceListSummary),
  }),
  get: endpoint({
    id: 'priceLists.get',
    method: 'GET',
    path: '/api/v1/price-lists/:id',
    access: readPrices,
    params: idParams,
    response: priceListSummary,
  }),
  create: endpoint({
    id: 'priceLists.create',
    method: 'POST',
    path: '/api/v1/price-lists',
    access: managePrices,
    body: priceListInput.extend({
      target: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('TIER'), tierId: uuid }),
        z.object({ kind: z.literal('CLIENT'), clientId: uuid }),
      ]),
    }),
    response: priceListSummary,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'priceLists.update',
    method: 'PATCH',
    path: '/api/v1/price-lists/:id',
    access: managePrices,
    params: idParams,
    body: priceListInput
      .omit({ code: true })
      .partial()
      .extend({ isActive: z.boolean().optional(), version }),
    response: priceListSummary,
  }),
  items: endpoint({
    id: 'priceLists.items',
    method: 'GET',
    path: '/api/v1/price-lists/:id/items',
    access: readPrices,
    params: idParams,
    query: pageQuery,
    response: pageOf(priceListItem),
  }),
  /**
   * Replaces the rows of the products named here, and leaves the other products alone. An empty
   * `rows` removes a product from the list.
   */
  saveItems: endpoint({
    id: 'priceLists.saveItems',
    method: 'PUT',
    path: '/api/v1/price-lists/:id/items',
    access: managePrices,
    params: idParams,
    body: z.object({
      version,
      products: z
        .array(
          z.object({
            productId: uuid,
            rows: z
              .array(
                z.object({
                  packagingId: uuid,
                  minQuantity: positiveDecimalString.default('1'),
                  unitPriceHt: positiveDecimalString,
                  discountRate: rateString.default('0'),
                }),
              )
              .max(40),
          }),
        )
        .min(1)
        .max(500),
    }),
    response: priceListSummary,
  }),
};

// Promotions ---------------------------------------------------------------------------

/**
 * `FREE_UNITS`: buy 10, get 1. It exists only with the flag `enable_promo_free_units`.
 * `PERCENT_DISCOUNT`: percent off. `AMOUNT_DISCOUNT`: dinars off each unit of the rule's packaging.
 */
export const promotionKind = z.enum(['FREE_UNITS', 'PERCENT_DISCOUNT', 'AMOUNT_DISCOUNT']);
const promotionRuleShape = {
  /** Exactly one of product and family. A family includes the families under it. */
  productId: uuid.nullable(),
  familyId: uuid.nullable(),
  /** The packaging that is counted. Null: base units. */
  packagingId: uuid.nullable(),
  /** From this quantity on. */
  buyQuantity: positiveDecimalString,
  /** Free goods: the same product and packaging unless named here. */
  freeProductId: uuid.nullable(),
  freePackagingId: uuid.nullable(),
  freeQuantity: positiveDecimalString.nullable(),
  /** Percent or dinars, following the kind. */
  discountValue: positiveDecimalString.nullable(),
  /** True: 20 bought give 2 free. False: once per line. */
  isRepeatable: z.boolean(),
};
export const promotion = z.object({
  id: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string().nullable(),
  kind: promotionKind,
  /** Limits it to a tier or to one client. Both null: everyone. */
  tierId: uuid.nullable(),
  clientId: uuid.nullable(),
  startsOn: fiscalDate,
  endsOn: fiscalDate.nullable(),
  isActive: z.boolean(),
  rules: z.array(z.object({ id: uuid, ...promotionRuleShape })),
  version,
});
export type Promotion = z.infer<typeof promotion>;
const promotionInput = z.object({
  code: code(40),
  nameFr: label,
  nameAr: label.nullable().optional(),
  kind: promotionKind,
  tierId: uuid.nullable().optional(),
  clientId: uuid.nullable().optional(),
  startsOn: fiscalDate,
  endsOn: fiscalDate.nullable().optional(),
  rules: z.array(z.object(promotionRuleShape).partial().required({ buyQuantity: true })).min(1),
});
export const promotions = {
  list: endpoint({
    id: 'promotions.list',
    method: 'GET',
    path: '/api/v1/promotions',
    access: readPrices,
    query: pageQuery,
    response: pageOf(promotion),
  }),
  create: endpoint({
    id: 'promotions.create',
    method: 'POST',
    path: '/api/v1/promotions',
    access: managePrices,
    body: promotionInput,
    response: promotion,
    status: 201,
    idempotent: true,
  }),
  /** `rules`, when sent, is the complete new set. */
  update: endpoint({
    id: 'promotions.update',
    method: 'PATCH',
    path: '/api/v1/promotions/:id',
    access: managePrices,
    params: idParams,
    body: promotionInput
      .omit({ code: true, kind: true })
      .partial()
      .extend({ isActive: z.boolean().optional(), version }),
    response: promotion,
  }),
};

// Quotes -------------------------------------------------------------------------------

export const marginStatus = z.enum(['OK', 'BELOW_MINIMUM', 'BELOW_COST', 'UNKNOWN']);
export type MarginStatus = z.infer<typeof marginStatus>;

export const quoteLine = z.object({
  /** Echo of the line's place in the request. */
  index: z.int(),
  productId: uuid,
  packagingId: uuid,
  quantity: z.string(),
  baseQuantity: z.string(),
  /** Before discount, for one unit of the packaging. Null when `rule` is NONE. */
  unitPriceHt: z.string().nullable(),
  rule: priceRule,
  priceListId: uuid.nullable(),
  /** Volume discount and promotion together, in percent. */
  discountRate: z.string(),
  volumeDiscountRate: z.string(),
  promotionId: uuid.nullable(),
  /** After discount, rounded to the centime. */
  lineHt: z.string().nullable(),
  tvaCode: z.string(),
  tvaRate: rateString.nullable(),
  /** Bonus goods to add as their own line, with a 100 % discount. */
  freeUnits: gated(
    z
      .object({
        promotionId: uuid,
        productId: uuid,
        packagingId: uuid,
        quantity: z.string(),
        baseQuantity: z.string(),
      })
      .nullable(),
    { flag: 'enable_promo_free_units' },
  ),
  /** Counts the cost of the bonus goods. UNKNOWN: no price or no cost yet. */
  margin: marginStatus,
  /** True when `enforce_pmp_min_margin` will stop this line at validation without an approval. */
  marginBlocks: z.boolean(),
  /** Only with `inventory.cost.read`. Percent of cost. */
  cost: z
    .object({
      pmp: z.string(),
      marginRate: signedRate.nullable(),
      minMarginRate: z.string().nullable(),
    })
    .nullable(),
});
export type QuoteLine = z.infer<typeof quoteLine>;

export const pricing = {
  /** Changes nothing. Prices a whole document at once, as each line is typed. */
  quote: endpoint({
    id: 'pricing.quote',
    method: 'POST',
    path: '/api/v1/pricing/quote',
    access: { ...readProducts, allowedUntil: 'READ_ONLY' },
    body: z.object({
      clientId: uuid.nullable().optional(),
      /** Today when left out. */
      date: fiscalDate.optional(),
      lines: z
        .array(
          z.object({
            productId: uuid,
            packagingId: uuid,
            quantity: positiveDecimalString,
            /** A price typed by the seller. The margin is then checked against it. */
            unitPriceHt: positiveDecimalString.optional(),
            discountRate: rateString.optional(),
          }),
        )
        .min(1)
        .max(500),
    }),
    response: z.object({ lines: z.array(quoteLine) }),
  }),
};
