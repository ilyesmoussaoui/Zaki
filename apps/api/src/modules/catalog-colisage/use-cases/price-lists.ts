import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { Prisma, recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { D, text4 } from '../domain/decimal.js';
import type { CatalogDeps } from '../ports.js';
import { amount } from '../presenter.js';
import { matchesText } from '../repository.js';
import {
  alreadyExists,
  dateColumn,
  dateOrNull,
  dateText,
  given,
  invalidField,
  notFound,
  onConstraint,
  pageOf,
} from '../support.js';

type Summary = z.input<typeof api.priceListSummary>;
const withCount = { _count: { select: { priceListItems: true } } } as const;
type Row = Prisma.PriceListGetPayload<{ include: typeof withCount }>;

const present = (row: Row): Summary => ({
  id: row.id,
  code: row.code,
  name: row.name,
  kind: row.kind,
  tierId: row.tierId,
  clientId: row.partnerId,
  validFrom: dateText(row.validFrom),
  validTo: dateOrNull(row.validTo),
  isActive: row.isActive,
  itemCount: row._count.priceListItems,
  version: row.version,
});

async function load(tx: TenantTx, id: string): Promise<Summary> {
  const row = await tx.priceList.findFirst({ where: { id }, include: withCount });
  if (!row) throw notFound();
  return present(row);
}

export async function listPriceLists(
  deps: CatalogDeps,
  query: z.output<typeof api.priceLists.list.query>,
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    const rows = await tx.priceList.findMany({
      where: {
        ...(query.cursor === undefined
          ? {}
          : { code: { gt: decodeCursor(z.string(), query.cursor) } }),
        ...given({ kind: query.kind, partnerId: query.clientId }),
        ...(query.q
          ? {
              OR: [
                { code: { contains: query.q, mode: 'insensitive' as const } },
                { name: { contains: query.q, mode: 'insensitive' as const } },
                { partner: { legalName: { contains: query.q, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      include: withCount,
      orderBy: { code: 'asc' },
      take: query.limit + 1,
    });
    return pageOf(rows, query.limit, present, (row) => encodeCursor(row.code));
  });
}

export const getPriceList = (deps: CatalogDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => load(tx, id));

export async function createPriceList(
  deps: CatalogDeps,
  input: z.output<typeof api.priceLists.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Summary> {
  const { target } = input;
  if (target.kind === 'TIER') {
    const tier = await tx.priceTier.findFirst({ where: { id: target.tierId } });
    if (!tier) throw invalidField('target.tierId', 'unknown');
  } else if (!(await deps.clients.read(tx, ctx, target.clientId))) {
    throw invalidField('target.clientId', 'unknown');
  }
  checkRange(input.validFrom, input.validTo ?? null);
  const { id } = await onConstraint(
    tx.priceList.create({
      data: {
        tenantId: ctx.tenantId,
        code: input.code,
        name: input.name,
        kind: target.kind,
        tierId: target.kind === 'TIER' ? target.tierId : null,
        partnerId: target.kind === 'CLIENT' ? target.clientId : null,
        validFrom: dateColumn(input.validFrom),
        validTo: input.validTo ? dateColumn(input.validTo) : null,
        createdAt: ctx.now,
      },
    }),
    { duplicate: alreadyExists('code') },
  );
  const list = await load(tx, id);
  await recordAudit(tx, ctx, {
    action: 'catalog.price_list.created',
    entityType: 'price_list',
    entityId: id,
    after: list,
  });
  return list;
}

const checkRange = (from: string, to: string | null) => {
  if (to !== null && to < from) throw invalidField('validTo', 'before_start');
};

async function bump(
  tx: TenantTx,
  id: string,
  version: number,
  data: Prisma.PriceListUncheckedUpdateManyInput = {},
): Promise<void> {
  const { count } = await tx.priceList.updateMany({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (count !== 1) throw new AppError('resource.version_conflict');
}

export async function updatePriceList(
  deps: CatalogDeps,
  id: string,
  input: z.output<typeof api.priceLists.update.body>,
  ctx: TenantContext,
): Promise<Summary> {
  return deps.db.withTenant(ctx, async (tx) => {
    const before = await load(tx, id);
    checkRange(
      input.validFrom ?? before.validFrom,
      input.validTo === undefined ? before.validTo : input.validTo,
    );
    await bump(tx, id, input.version, {
      ...given({ name: input.name, isActive: input.isActive }),
      ...(input.validFrom === undefined ? {} : { validFrom: dateColumn(input.validFrom) }),
      ...(input.validTo === undefined
        ? {}
        : { validTo: input.validTo === null ? null : dateColumn(input.validTo) }),
    });
    const after = await load(tx, id);
    await recordAudit(tx, ctx, {
      action: 'catalog.price_list.updated',
      entityType: 'price_list',
      entityId: id,
      before,
      after,
    });
    return after;
  });
}

const itemCursor = z.tuple([z.string(), z.string(), z.string(), z.string()]);
interface ItemRow {
  id: string;
  product_id: string;
  sku: string;
  name_fr: string;
  name_ar: string | null;
  packaging_id: string;
  packaging_name_fr: string;
  packaging_name_ar: string | null;
  base_quantity: Prisma.Decimal;
  min_quantity: Prisma.Decimal;
  unit_price_ht: Prisma.Decimal;
  discount_rate: Prisma.Decimal;
}

export async function listItems(
  deps: CatalogDeps,
  id: string,
  query: z.output<typeof api.priceLists.items.query>,
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    await load(tx, id);
    const conditions = [
      Prisma.sql`i.tenant_id = ${ctx.tenantId}::uuid`,
      Prisma.sql`i.price_list_id = ${id}::uuid`,
    ];
    if (query.cursor !== undefined) {
      const [sku, base, min, last] = decodeCursor(itemCursor, query.cursor);
      conditions.push(
        Prisma.sql`(p.sku, k.base_quantity, i.min_quantity, i.id) > (${sku}, ${base}::numeric, ${min}::numeric, ${last}::uuid)`,
      );
    }
    if (query.q) conditions.push(matchesText(query.q));
    const rows = await tx.$queryRaw<ItemRow[]>`
      SELECT i.id, i.product_id, p.sku, p.name_fr, p.name_ar, i.packaging_id,
             k.name_fr AS packaging_name_fr, k.name_ar AS packaging_name_ar, k.base_quantity,
             i.min_quantity, i.unit_price_ht, i.discount_rate
        FROM price_list_items i
        JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
        JOIN product_packagings k ON k.tenant_id = i.tenant_id AND k.id = i.packaging_id
       WHERE ${Prisma.join(conditions, ' AND ')}
       ORDER BY p.sku, k.base_quantity, i.min_quantity, i.id LIMIT ${query.limit + 1}`;
    return pageOf(
      rows,
      query.limit,
      (row): z.input<typeof api.priceListItem> => ({
        id: row.id,
        productId: row.product_id,
        sku: row.sku,
        nameFr: row.name_fr,
        nameAr: row.name_ar,
        packagingId: row.packaging_id,
        packagingNameFr: row.packaging_name_fr,
        packagingNameAr: row.packaging_name_ar,
        minQuantity: amount(row.min_quantity),
        unitPriceHt: amount(row.unit_price_ht),
        discountRate: amount(row.discount_rate),
      }),
      (row) =>
        encodeCursor([row.sku, row.base_quantity.toFixed(8), row.min_quantity.toFixed(4), row.id]),
    );
  });
}

export async function saveItems(
  deps: CatalogDeps,
  id: string,
  input: z.output<typeof api.priceLists.saveItems.body>,
  ctx: TenantContext,
): Promise<Summary> {
  return deps.db.withTenant(ctx, async (tx) => {
    await load(tx, id);
    await bump(tx, id, input.version);
    const productIds = input.products.map((p) => p.productId);
    const owners = new Map(
      (
        await tx.productPackaging.findMany({
          where: { productId: { in: productIds }, archivedAt: null },
          select: { id: true, productId: true },
        })
      ).map((row) => [row.id, row.productId]),
    );
    const known = new Set(owners.values());
    const rows: Prisma.PriceListItemCreateManyInput[] = [];
    const seen = new Set<string>();
    for (const [i, product] of input.products.entries()) {
      if (!known.has(product.productId)) throw invalidField(`products.${i}.productId`, 'unknown');
      if (seen.has(product.productId)) throw invalidField(`products.${i}.productId`, 'repeated');
      seen.add(product.productId);
      for (const [j, row] of product.rows.entries()) {
        const path = `products.${i}.rows.${j}`;
        if (owners.get(row.packagingId) !== product.productId) {
          throw invalidField(`${path}.packagingId`, 'unknown');
        }
        if (!D(row.minQuantity).gt(0)) throw invalidField(`${path}.minQuantity`, 'not_positive');
        if (D(row.discountRate).gt(100)) throw invalidField(`${path}.discountRate`, 'over_100');
        const key = `${row.packagingId} ${text4(D(row.minQuantity))}`;
        if (seen.has(key)) throw invalidField(`${path}.minQuantity`, 'repeated');
        seen.add(key);
        rows.push({
          ...row,
          tenantId: ctx.tenantId,
          priceListId: id,
          productId: product.productId,
        });
      }
    }
    const view = async () =>
      (
        await tx.priceListItem.findMany({
          where: { priceListId: id, productId: { in: productIds } },
          orderBy: [{ productId: 'asc' }, { packagingId: 'asc' }, { minQuantity: 'asc' }],
        })
      ).map((r) => ({
        productId: r.productId,
        packagingId: r.packagingId,
        minQuantity: amount(r.minQuantity),
        unitPriceHt: amount(r.unitPriceHt),
        discountRate: amount(r.discountRate),
      }));
    const before = await view();
    await tx.priceListItem.deleteMany({
      where: { priceListId: id, productId: { in: productIds } },
    });
    await tx.priceListItem.createMany({ data: rows });
    // Who changed which price, and from what, is the first question when a margin drops.
    await recordAudit(tx, ctx, {
      action: 'catalog.price_list.prices_changed',
      entityType: 'price_list',
      entityId: id,
      before,
      after: await view(),
    });
    return load(tx, id);
  });
}
