import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { z as zod } from 'zod';
import { customFieldsToSave } from '../../custom-fields/index.js';
import { barcodeSpellings, detectBarcodeType, isValidBarcode } from '../domain/barcode.js';
import { D } from '../domain/decimal.js';
import { ancestry } from '../domain/margin.js';
import { buildLadder } from '../domain/packaging.js';
import type { CatalogDeps } from '../ports.js';
import { presentProduct } from '../presenter.js';
import * as repo from '../repository.js';
import { alreadyExists, given, invalidField, notFound, onConstraint, pageOf } from '../support.js';

type CreateInput = z.output<typeof api.products.create.body>;
type UpdateInput = z.output<typeof api.products.update.body>;
type PackagingInput = CreateInput['packagings'][number];

const cursorKey = zod.string();

export async function listProducts(
  deps: CatalogDeps,
  query: z.output<typeof api.products.list.query>,
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    const { familyId } = query;
    let familyIds: string[] | null = null;
    if (familyId) {
      const tree = await repo.familyTree(tx);
      familyIds = [...tree.keys()].filter((id) => ancestry(id, tree).includes(familyId));
    }
    const rows = await repo.listProducts(tx, {
      after: query.cursor === undefined ? null : decodeCursor(cursorKey, query.cursor),
      take: query.limit + 1,
      text: query.q,
      familyIds,
      brandId: query.brandId,
      status: query.status,
    });
    const rates = await deps.tva.on(tx, ctx.fiscalDate);
    return pageOf(
      rows,
      query.limit,
      (row) => presentProduct(row, rates),
      (row) => encodeCursor(row.sku),
    );
  });
}

export async function getProduct(deps: CatalogDeps, id: string, ctx: TenantContext) {
  return deps.db.withTenant(ctx, async (tx) => load(deps, tx, id, ctx));
}

async function load(deps: CatalogDeps, tx: TenantTx, id: string, ctx: TenantContext) {
  const row = await repo.findProduct(tx, id);
  if (!row) throw notFound();
  return presentProduct(row, await deps.tva.on(tx, ctx.fiscalDate));
}

export async function createProduct(
  deps: CatalogDeps,
  input: CreateInput,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const { packagings, customFields, ...fields } = input;
  const unit = await tx.unit.findFirst({ where: { id: input.baseUnitId } });
  if (!unit) throw invalidField('baseUnitId', 'unknown');
  await checkFields(deps, tx, fields, ctx);
  const { id } = await onConstraint(
    tx.product.create({
      data: {
        ...given(columns(fields)),
        customFields: await customFieldsToSave(tx, ctx, {
          entity: 'PRODUCT',
          input: customFields,
          previous: null,
        }),
        tenantId: ctx.tenantId,
        sku: input.sku,
        kind: input.kind,
        nameFr: input.nameFr,
        tvaCode: input.tvaCode,
        baseUnitId: input.baseUnitId,
        createdAt: ctx.now,
      },
    }),
    { duplicate: alreadyExists('sku') },
  );
  await savePackagings(tx, ctx, { id, unit }, packagings);
  const product = await load(deps, tx, id, ctx);
  await recordAudit(tx, ctx, {
    action: 'catalog.product.created',
    entityType: 'product',
    entityId: id,
    after: product,
  });
  return product;
}

export async function updateProduct(
  deps: CatalogDeps,
  id: string,
  input: UpdateInput,
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    const { packagings, version, customFields, ...fields } = input;
    const row = await repo.findProduct(tx, id);
    if (!row) throw notFound();
    if (row.status === 'ARCHIVED') throw new AppError('resource.invalid_state');
    const before = await load(deps, tx, id, ctx);
    await checkFields(deps, tx, fields, ctx, before);
    // Takes the row lock, so two people cannot rewrite the packagings at once.
    await bump(tx, id, version, {
      ...given(columns(fields)),
      customFields: await customFieldsToSave(tx, ctx, {
        entity: 'PRODUCT',
        input: customFields,
        previous: row.customFields,
      }),
    });
    if (packagings) await savePackagings(tx, ctx, { id, unit: row.baseUnit }, packagings);
    const after = await load(deps, tx, id, ctx);
    await recordAudit(tx, ctx, {
      action: 'catalog.product.updated',
      entityType: 'product',
      entityId: id,
      before,
      after,
    });
    return after;
  });
}

export async function setProductStatus(
  deps: CatalogDeps,
  id: string,
  input: z.output<typeof api.products.setStatus.body>,
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    const row = await repo.findProduct(tx, id);
    if (!row) throw notFound();
    if (input.status === 'ARCHIVED') {
      const stock = (await deps.stock.read(tx, ctx, [id])).get(id);
      const holds = stock?.levels.some((l) => !l.onHand.isZero() || !l.reserved.isZero());
      // Archived goods leave the lists, and stock nobody sees is stock nobody counts.
      if (holds) throw new AppError('resource.in_use', { params: { reason: 'stock' } });
    }
    await bump(tx, id, input.version, {
      status: input.status,
      archivedAt: input.status === 'ARCHIVED' ? ctx.now : null,
    });
    await recordAudit(tx, ctx, {
      action: 'catalog.product.status_changed',
      entityType: 'product',
      entityId: id,
      before: { status: row.status },
      after: { status: input.status },
    });
    return load(deps, tx, id, ctx);
  });
}

type Changes = Parameters<TenantTx['product']['updateMany']>[0]['data'];
async function bump(tx: TenantTx, id: string, version: number, data: Changes): Promise<void> {
  const { count } = await onConstraint(
    tx.product.updateMany({
      where: { id, version },
      data: { ...data, version: { increment: 1 } },
    }),
    { duplicate: alreadyExists('sku') },
  );
  if (count !== 1) throw new AppError('resource.version_conflict');
}

type Fields = Omit<UpdateInput, 'packagings' | 'version' | 'customFields'>;
const columns = (f: Fields) => ({
  sku: f.sku,
  nameFr: f.nameFr,
  nameAr: f.nameAr,
  familyId: f.familyId,
  brandId: f.brandId,
  tvaCode: f.tvaCode,
  shelfLifeDays: f.shelfLifeDays,
  minMarginRate: f.minMarginRate,
  minStock: f.minStock,
  maxStock: f.maxStock,
  hsCode: f.hsCode,
  originCountry: f.originCountry,
  tracksLots: f.tracksLots,
});

async function checkFields(
  deps: CatalogDeps,
  tx: TenantTx,
  fields: Fields,
  ctx: TenantContext,
  stored?: { minStock: string; maxStock: string | null },
): Promise<void> {
  if (fields.familyId && !(await tx.productFamily.findFirst({ where: { id: fields.familyId } }))) {
    throw invalidField('familyId', 'unknown');
  }
  if (fields.brandId && !(await tx.brand.findFirst({ where: { id: fields.brandId } }))) {
    throw invalidField('brandId', 'unknown');
  }
  const min = fields.minStock ?? stored?.minStock ?? '0';
  const max = fields.maxStock === undefined ? (stored?.maxStock ?? null) : fields.maxStock;
  if (max !== null && D(max).lt(min)) throw invalidField('maxStock', 'below_minimum');
  if (fields.tvaCode !== undefined) {
    const rates = await deps.tva.on(tx, ctx.fiscalDate);
    // With no published ruleset the code cannot be checked. Validation of a sale will be refused.
    if (rates.size > 0 && !rates.has(fields.tvaCode)) throw invalidField('tvaCode', 'unknown');
  }
}

/** Makes the stored levels equal to the given ones. Levels are retired, never deleted. */
async function savePackagings(
  tx: TenantTx,
  ctx: TenantContext,
  product: { readonly id: string; readonly unit: { readonly allowsDecimals: boolean } },
  input: readonly PackagingInput[],
): Promise<void> {
  const ladder = buildLadder(input, product.unit);
  if ('fault' in ladder) {
    const { index, field, code } = ladder.fault;
    throw invalidField(`packagings.${index}.${field}`, code);
  }
  await checkBarcodes(tx, product.id, input);

  const stored = await tx.productPackaging.findMany({ where: { productId: product.id } });
  const kept: string[] = [];
  let previous: string | null = null;
  // Barcodes may move from one level to another, so all of them go first.
  await tx.productBarcode.deleteMany({
    where: { packagingId: { in: stored.map((row) => row.id) } },
  });
  for (const [index, level] of input.entries()) {
    const size = ladder.levels[index];
    if (!size) throw new Error('The ladder has one entry per level');
    const same = stored.find(
      (row) => row.level === level.level && row.baseQuantity.eq(size.baseQuantity),
    );
    // Same size, archived or not: it is the same carton, and old prices apply to it again.
    if (level.id !== undefined && level.id !== same?.id) {
      const known = stored.some((row) => row.id === level.id);
      throw invalidField(
        `packagings.${index}.${known ? 'containsQuantity' : 'id'}`,
        known ? 'size_is_fixed' : 'unknown',
      );
    }
    const data = {
      nameFr: level.nameFr,
      nameAr: level.nameAr ?? null,
      containsId: previous,
      containsQuantity: size.containsQuantity,
      grossWeightKg: level.grossWeightKg ?? null,
      volumeM3: level.volumeM3 ?? null,
      isSalesDefault: size.isSalesDefault,
      isPurchaseDefault: size.isPurchaseDefault,
      archivedAt: null,
    };
    let id: string;
    if (same) {
      id = same.id;
      await tx.productPackaging.updateMany({ where: { id }, data });
    } else {
      const created: { id: string } = await tx.productPackaging.create({
        data: {
          ...data,
          tenantId: ctx.tenantId,
          productId: product.id,
          level: level.level,
          baseQuantity: size.baseQuantity,
          createdAt: ctx.now,
        },
      });
      id = created.id;
    }
    kept.push(id);
    previous = id;
    const primary = Math.max(
      level.barcodes.findIndex((b) => b.isPrimary),
      0,
    );
    await onConstraint(
      tx.productBarcode.createMany({
        data: level.barcodes.map((b, at) => ({
          tenantId: ctx.tenantId,
          packagingId: id,
          code: b.code,
          type: b.type ?? detectBarcodeType(b.code),
          isPrimary: at === primary,
        })),
      }),
      { duplicate: alreadyExists('barcode') },
    );
  }
  await tx.productPackaging.updateMany({
    where: { productId: product.id, id: { notIn: kept }, archivedAt: null },
    data: { archivedAt: ctx.now, isSalesDefault: false, isPurchaseDefault: false },
  });
}

async function checkBarcodes(
  tx: TenantTx,
  productId: string,
  input: readonly PackagingInput[],
): Promise<void> {
  const places = new Map<string, string>();
  for (const [i, level] of input.entries()) {
    for (const [j, { code, type }] of level.barcodes.entries()) {
      const path = `packagings.${i}.barcodes.${j}.code`;
      if (type !== undefined && !isValidBarcode(code, type)) {
        throw invalidField(path, 'barcode_check_digit');
      }
      // Two spellings of one label would make a scan ambiguous.
      if (barcodeSpellings(code).some((c) => places.has(c))) {
        throw invalidField(path, 'barcode_repeated');
      }
      places.set(code, path);
    }
  }
  const taken = await tx.productBarcode.findFirst({
    where: {
      code: { in: [...places.keys()].flatMap(barcodeSpellings) },
      packaging: { productId: { not: productId } },
    },
    include: { packaging: { select: { product: { select: { sku: true } } } } },
  });
  if (!taken) return;
  const path = barcodeSpellings(taken.code).flatMap((c) => places.get(c) ?? [])[0];
  throw new AppError('resource.already_exists', {
    params: { field: 'barcode', barcode: taken.code, sku: taken.packaging.product.sku },
    ...(path ? { fields: [{ path, code: 'barcode_taken' }] } : {}),
  });
}
