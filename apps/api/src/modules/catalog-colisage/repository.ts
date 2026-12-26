import { Prisma, type TenantTx } from '../../platform/database/index.js';
import { dateColumn, fold, foldPattern, likePattern } from './support.js';

const productParts = {
  baseUnit: true,
  productPackagings: {
    where: { archivedAt: null },
    include: { productBarcodes: { orderBy: [{ isPrimary: 'desc' }, { code: 'asc' }] } },
    orderBy: { baseQuantity: 'asc' },
  },
} satisfies Prisma.ProductInclude;
export type ProductRow = Prisma.ProductGetPayload<{ include: typeof productParts }>;
export type PackagingRow = ProductRow['productPackagings'][number];

export const findProduct = (tx: TenantTx, id: string): Promise<ProductRow | null> =>
  tx.product.findFirst({ where: { id }, include: productParts });

export const findProducts = (tx: TenantTx, ids: readonly string[]): Promise<ProductRow[]> =>
  tx.product.findMany({ where: { id: { in: [...new Set(ids)] } }, include: productParts });

const wordsOf = (text: string) => fold(text).split(/\s+/).filter(Boolean).slice(0, 8);
/** Read once for all: joined to each product, the barcodes would be read again for each of them. */
const hasBarcode = (condition: Prisma.Sql) =>
  Prisma.sql`p.id = ANY(ARRAY(SELECT k.product_id FROM product_barcodes b
      JOIN product_packagings k ON k.tenant_id = b.tenant_id AND k.id = b.packaging_id
     WHERE b.tenant_id = (SELECT zaki_current_tenant()) AND ${condition}))`;

/**
 * Every word must appear somewhere in the reference, a name or a barcode. `the` finds `Thé` and
 * `احمد` finds `أحمد`.
 */
export const matchesText = (text: string) =>
  Prisma.join(
    wordsOf(text).map(
      (word) =>
        Prisma.sql`(lower(p.sku || ' ' || p.name_fr || ' ' || coalesce(p.name_ar, '')) ~ ${foldPattern(word)}
        OR ${hasBarcode(Prisma.sql`b.code LIKE ${likePattern(word)}`)})`,
    ),
    ' AND ',
  );

export async function searchProducts(
  tx: TenantTx,
  text: string,
  limit: number,
): Promise<ProductRow[]> {
  const typed = fold(text.trim());
  if (wordsOf(text).length === 0) return [];
  const starts = `^${foldPattern(typed)}`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM products p
     WHERE p.tenant_id = (SELECT zaki_current_tenant()) AND p.status = 'ACTIVE' AND ${matchesText(text)}
     ORDER BY (lower(p.sku) = ${typed} OR ${hasBarcode(Prisma.sql`lower(b.code) = ${typed}`)}) DESC,
              (lower(p.sku) ~ ${starts}) DESC,
              (lower(p.name_fr) ~ ${starts} OR lower(coalesce(p.name_ar, '')) ~ ${starts}) DESC,
              p.name_fr, p.id
     LIMIT ${limit}`;
  const order = new Map(rows.map((row, index) => [row.id, index]));
  const found = await findProducts(tx, [...order.keys()]);
  return found.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

export async function listProducts(
  tx: TenantTx,
  page: {
    readonly after: string | null;
    readonly take: number;
    readonly text: string | undefined;
    readonly familyIds: readonly string[] | null;
    readonly brandId: string | undefined;
    readonly status: 'ACTIVE' | 'BLOCKED' | 'ARCHIVED' | undefined;
  },
): Promise<ProductRow[]> {
  const conditions = [Prisma.sql`p.tenant_id = (SELECT zaki_current_tenant())`];
  if (page.after !== null) conditions.push(Prisma.sql`p.sku > ${page.after}`);
  if (page.text && wordsOf(page.text).length > 0) conditions.push(matchesText(page.text));
  if (page.familyIds) {
    conditions.push(Prisma.sql`p.family_id = ANY(${[...page.familyIds]}::uuid[])`);
  }
  if (page.brandId) conditions.push(Prisma.sql`p.brand_id = ${page.brandId}::uuid`);
  conditions.push(
    page.status
      ? Prisma.sql`p.status = ${page.status}::product_status`
      : Prisma.sql`p.status <> 'ARCHIVED'`,
  );
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM products p WHERE ${Prisma.join(conditions, ' AND ')} ORDER BY p.sku LIMIT ${page.take}`;
  const found = await findProducts(
    tx,
    rows.map((row) => row.id),
  );
  const order = new Map(rows.map((row, index) => [row.id, index]));
  return found.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

/** Active goods by name. Returns the rows in that order. */
export async function listShelf(
  tx: TenantTx,
  page: {
    readonly text: string | undefined;
    readonly ids: readonly string[] | undefined;
    readonly familyIds: readonly string[] | null;
    readonly hiddenIds: readonly string[];
    readonly after: readonly [name: string, id: string] | undefined;
    readonly take: number;
  },
): Promise<ProductRow[]> {
  const conditions = [
    Prisma.sql`p.tenant_id = (SELECT zaki_current_tenant())`,
    Prisma.sql`p.status = 'ACTIVE' AND p.kind = 'GOODS'`,
  ];
  if (page.text && wordsOf(page.text).length > 0) conditions.push(matchesText(page.text));
  if (page.ids) conditions.push(Prisma.sql`p.id = ANY(${[...page.ids]}::uuid[])`);
  if (page.familyIds) {
    conditions.push(Prisma.sql`p.family_id = ANY(${[...page.familyIds]}::uuid[])`);
  }
  if (page.hiddenIds.length > 0) {
    // `<> ALL` is unknown for a product without a family, and would hide it.
    conditions.push(
      Prisma.sql`(p.family_id IS NULL OR p.family_id <> ALL(${[...page.hiddenIds]}::uuid[]))`,
    );
  }
  if (page.after) {
    conditions.push(Prisma.sql`(p.name_fr, p.id) > (${page.after[0]}, ${page.after[1]}::uuid)`);
  }
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM products p WHERE ${Prisma.join(conditions, ' AND ')}
     ORDER BY p.name_fr, p.id LIMIT ${page.take}`;
  const found = new Map(
    (
      await findProducts(
        tx,
        rows.map((row) => row.id),
      )
    ).map((row) => [row.id, row]),
  );
  return rows.flatMap(({ id }) => found.get(id) ?? []);
}

export async function familiesOnShelf(tx: TenantTx): Promise<string[]> {
  const rows = await tx.product.findMany({
    where: { status: 'ACTIVE', kind: 'GOODS', familyId: { not: null } },
    distinct: ['familyId'],
    select: { familyId: true },
  });
  return rows.flatMap((row) => row.familyId ?? []);
}

export async function findPackagingByBarcode(
  tx: TenantTx,
  codes: readonly string[],
): Promise<{ packagingId: string; productId: string } | null> {
  const found = await tx.productBarcode.findFirst({
    where: { code: { in: [...codes] }, packaging: { archivedAt: null } },
    include: { packaging: { select: { productId: true } } },
  });
  return found && { packagingId: found.packagingId, productId: found.packaging.productId };
}

export interface FamilyFacts {
  readonly nameFr: string;
  readonly nameAr: string | null;
  readonly parentId: string | null;
  readonly minMarginRate: string | null;
}
export async function familyTree(tx: TenantTx): Promise<Map<string, FamilyFacts>> {
  const rows = await tx.productFamily.findMany({
    select: { id: true, nameFr: true, nameAr: true, parentId: true, minMarginRate: true },
  });
  return new Map(
    rows.map((row) => [
      row.id,
      {
        nameFr: row.nameFr,
        nameAr: row.nameAr,
        parentId: row.parentId,
        minMarginRate: row.minMarginRate?.toFixed(4) ?? null,
      },
    ]),
  );
}

// Prices ------------------------------------------------------------------------------

const itemParts = { packaging: { select: { id: true, baseQuantity: true } } } as const;
export type PriceItemRow = Prisma.PriceListItemGetPayload<{ include: typeof itemParts }>;
export interface PriceListRows {
  readonly id: string;
  readonly kind: 'TIER' | 'CLIENT';
  readonly tierId: string | null;
  readonly items: readonly PriceItemRow[];
}

const validOn = (date: string) => {
  const day = dateColumn(date);
  return { validFrom: { lte: day }, OR: [{ validTo: null }, { validTo: { gte: day } }] };
};

/** Lists that apply on a date, newest first, with their rows for these products. */
export async function applicableLists(
  tx: TenantTx,
  filter: {
    readonly date: string;
    readonly clientId: string | null;
    readonly tierIds: readonly string[];
    readonly productIds: readonly string[];
  },
): Promise<PriceListRows[]> {
  const lists = await tx.priceList.findMany({
    where: {
      isActive: true,
      AND: [
        validOn(filter.date),
        {
          OR: [
            { kind: 'TIER', tierId: { in: [...filter.tierIds] } },
            ...(filter.clientId ? [{ kind: 'CLIENT' as const, partnerId: filter.clientId }] : []),
          ],
        },
      ],
    },
    select: {
      id: true,
      kind: true,
      tierId: true,
      priceListItems: {
        where: { productId: { in: [...new Set(filter.productIds)] } },
        include: itemParts,
      },
    },
    orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
  });
  return lists.map(({ priceListItems, ...list }) => ({ ...list, items: priceListItems }));
}

const promotionParts = {
  promotionRules: { orderBy: { id: 'asc' } },
} satisfies Prisma.PromotionInclude;
export type PromotionRow = Prisma.PromotionGetPayload<{ include: typeof promotionParts }>;
export const findPromotion = (tx: TenantTx, id: string): Promise<PromotionRow | null> =>
  tx.promotion.findFirst({ where: { id }, include: promotionParts });
export const listPromotions = (
  tx: TenantTx,
  page: { after: string | null; take: number; text: string | undefined; freeUnits: boolean },
): Promise<PromotionRow[]> =>
  tx.promotion.findMany({
    where: {
      ...(page.after === null ? {} : { code: { gt: page.after } }),
      // Behind a closed flag these do not exist.
      ...(page.freeUnits ? {} : { kind: { not: 'FREE_UNITS' as const } }),
      ...(page.text
        ? {
            OR: [
              { code: { contains: page.text, mode: 'insensitive' as const } },
              { nameFr: { contains: page.text, mode: 'insensitive' as const } },
              { nameAr: { contains: page.text } },
            ],
          }
        : {}),
    },
    include: promotionParts,
    orderBy: { code: 'asc' },
    take: page.take,
  });

export async function applicablePromotions(
  tx: TenantTx,
  filter: { date: string; clientId: string | null; tierId: string | null },
): Promise<PromotionRow[]> {
  const day = dateColumn(filter.date);
  return tx.promotion.findMany({
    where: {
      isActive: true,
      startsOn: { lte: day },
      AND: [
        { OR: [{ endsOn: null }, { endsOn: { gte: day } }] },
        { OR: [{ tierId: null }, ...(filter.tierId ? [{ tierId: filter.tierId }] : [])] },
        { OR: [{ partnerId: null }, ...(filter.clientId ? [{ partnerId: filter.clientId }] : [])] },
      ],
    },
    include: promotionParts,
    orderBy: { id: 'asc' },
  });
}

export const findPackagings = (tx: TenantTx, ids: readonly string[]) =>
  tx.productPackaging.findMany({ where: { id: { in: [...new Set(ids)] } } });

/** Clients with a price list or a promotion of their own on that day. */
export async function clientsWithOwnTerms(
  tx: TenantTx,
  date: string,
  clientIds: readonly string[],
): Promise<Set<string>> {
  const day = dateColumn(date);
  const partnerId = { in: [...clientIds] };
  const lists = await tx.priceList.findMany({
    where: { ...validOn(date), kind: 'CLIENT', isActive: true, partnerId },
    select: { partnerId: true },
  });
  const promotions = await tx.promotion.findMany({
    where: {
      isActive: true,
      partnerId,
      startsOn: { lte: day },
      OR: [{ endsOn: null }, { endsOn: { gte: day } }],
    },
    select: { partnerId: true },
  });
  return new Set([...lists, ...promotions].flatMap((row) => row.partnerId ?? []));
}
