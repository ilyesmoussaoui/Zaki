import { isOpen, type api } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { D } from '../domain/decimal.js';
import type { CatalogDeps } from '../ports.js';
import { amount, amountOrNull } from '../presenter.js';
import * as repo from '../repository.js';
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

type Promotion = z.input<typeof api.promotion>;
type CreateInput = z.output<typeof api.promotions.create.body>;
type RuleInput = CreateInput['rules'][number];
type Kind = CreateInput['kind'];

export const freeUnitsOpen = (ctx: Pick<TenantContext, 'entitlements'>): boolean =>
  isOpen({ flag: 'enable_promo_free_units' }, ctx.entitlements);

const present = (row: repo.PromotionRow): Promotion => ({
  id: row.id,
  code: row.code,
  nameFr: row.nameFr,
  nameAr: row.nameAr,
  kind: row.kind,
  tierId: row.tierId,
  clientId: row.partnerId,
  startsOn: dateText(row.startsOn),
  endsOn: dateOrNull(row.endsOn),
  isActive: row.isActive,
  rules: row.promotionRules.map((rule) => ({
    id: rule.id,
    productId: rule.productId,
    familyId: rule.familyId,
    packagingId: rule.packagingId,
    buyQuantity: amount(rule.buyQuantity),
    freeProductId: rule.freeProductId,
    freePackagingId: rule.freePackagingId,
    freeQuantity: amountOrNull(rule.freeQuantity),
    discountValue: amountOrNull(rule.discountValue),
    isRepeatable: rule.isRepeatable,
  })),
  version: row.version,
});

export async function listPromotions(
  deps: CatalogDeps,
  query: z.output<typeof api.promotions.list.query>,
  ctx: TenantContext,
) {
  return deps.db.withTenant(ctx, async (tx) => {
    const rows = await repo.listPromotions(tx, {
      after: query.cursor === undefined ? null : decodeCursor(z.string(), query.cursor),
      take: query.limit + 1,
      text: query.q,
      freeUnits: freeUnitsOpen(ctx),
    });
    return pageOf(rows, query.limit, present, (row) => encodeCursor(row.code));
  });
}

export async function createPromotion(
  deps: CatalogDeps,
  input: CreateInput,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Promotion> {
  if (input.kind === 'FREE_UNITS' && !freeUnitsOpen(ctx)) throw invalidField('kind', 'unknown');
  await checkTarget(deps, tx, ctx, input);
  checkRange(input.startsOn, input.endsOn ?? null);
  await checkRules(tx, input.kind, input.rules);
  const { id } = await onConstraint(
    tx.promotion.create({
      data: {
        tenantId: ctx.tenantId,
        code: input.code,
        nameFr: input.nameFr,
        nameAr: input.nameAr ?? null,
        kind: input.kind,
        tierId: input.tierId ?? null,
        partnerId: input.clientId ?? null,
        startsOn: dateColumn(input.startsOn),
        endsOn: input.endsOn ? dateColumn(input.endsOn) : null,
        createdAt: ctx.now,
      },
    }),
    { duplicate: alreadyExists('code') },
  );
  await saveRules(tx, ctx, id, input.rules);
  const after = await load(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action: 'catalog.promotion.created',
    entityType: 'promotion',
    entityId: id,
    after,
  });
  return after;
}

export async function updatePromotion(
  deps: CatalogDeps,
  id: string,
  input: z.output<typeof api.promotions.update.body>,
  ctx: TenantContext,
): Promise<Promotion> {
  return deps.db.withTenant(ctx, async (tx) => {
    const before = await load(tx, ctx, id);
    await checkTarget(deps, tx, ctx, input);
    checkRange(
      input.startsOn ?? before.startsOn,
      input.endsOn === undefined ? before.endsOn : input.endsOn,
    );
    if (input.rules) await checkRules(tx, before.kind, input.rules);
    const { count } = await tx.promotion.updateMany({
      where: { id, version: input.version },
      data: {
        ...given({
          nameFr: input.nameFr,
          nameAr: input.nameAr,
          tierId: input.tierId,
          partnerId: input.clientId,
          isActive: input.isActive,
        }),
        ...(input.startsOn === undefined ? {} : { startsOn: dateColumn(input.startsOn) }),
        ...(input.endsOn === undefined
          ? {}
          : { endsOn: input.endsOn === null ? null : dateColumn(input.endsOn) }),
        version: { increment: 1 },
      },
    });
    if (count !== 1) throw new AppError('resource.version_conflict');
    if (input.rules) {
      await tx.promotionRule.deleteMany({ where: { promotionId: id } });
      await saveRules(tx, ctx, id, input.rules);
    }
    const after = await load(tx, ctx, id);
    await recordAudit(tx, ctx, {
      action: 'catalog.promotion.updated',
      entityType: 'promotion',
      entityId: id,
      before,
      after,
    });
    return after;
  });
}

async function load(tx: TenantTx, ctx: TenantContext, id: string): Promise<Promotion> {
  const row = await repo.findPromotion(tx, id);
  if (!row || (row.kind === 'FREE_UNITS' && !freeUnitsOpen(ctx))) throw notFound();
  return present(row);
}

const checkRange = (from: string, to: string | null) => {
  if (to !== null && to < from) throw invalidField('endsOn', 'before_start');
};

async function checkTarget(
  deps: CatalogDeps,
  tx: TenantTx,
  ctx: TenantContext,
  input: { tierId?: string | null | undefined; clientId?: string | null | undefined },
): Promise<void> {
  if (input.tierId && !(await tx.priceTier.findFirst({ where: { id: input.tierId } }))) {
    throw invalidField('tierId', 'unknown');
  }
  if (input.clientId && !(await deps.clients.read(tx, ctx, input.clientId))) {
    throw invalidField('clientId', 'unknown');
  }
}

async function checkRules(tx: TenantTx, kind: Kind, rules: readonly RuleInput[]): Promise<void> {
  const packagings = new Map(
    (
      await repo.findPackagings(
        tx,
        rules.flatMap((r) => [r.packagingId ?? [], r.freePackagingId ?? []].flat()),
      )
    ).map((row) => [row.id, row.productId]),
  );
  const products = new Set(
    (
      await repo.findProducts(
        tx,
        rules.flatMap((r) => [r.productId ?? [], r.freeProductId ?? []].flat()),
      )
    ).map((row) => row.id),
  );
  const families = await repo.familyTree(tx);
  for (const [i, rule] of rules.entries()) {
    const fail = (field: string, code: string) => invalidField(`rules.${i}.${field}`, code);
    const { productId, familyId, packagingId, freeProductId, freePackagingId } = rule;
    if (Boolean(productId) === Boolean(familyId)) throw fail('productId', 'product_or_family');
    if (productId && !products.has(productId)) throw fail('productId', 'unknown');
    if (familyId && !families.has(familyId)) throw fail('familyId', 'unknown');
    // A family has no packaging of its own, so its quantities are counted in base units.
    if (packagingId && packagings.get(packagingId) !== productId) {
      throw fail('packagingId', 'unknown');
    }
    if (!D(rule.buyQuantity).gt(0)) throw fail('buyQuantity', 'not_positive');
    if (kind === 'FREE_UNITS') {
      if (!rule.freeQuantity || !D(rule.freeQuantity).gt(0)) throw fail('freeQuantity', 'required');
      if (rule.discountValue) throw fail('discountValue', 'not_used');
      if (freeProductId && !products.has(freeProductId)) throw fail('freeProductId', 'unknown');
      if (freePackagingId && packagings.get(freePackagingId) !== (freeProductId ?? productId)) {
        throw fail('freePackagingId', 'unknown');
      }
    } else {
      if (!rule.discountValue || !D(rule.discountValue).gt(0)) {
        throw fail('discountValue', 'required');
      }
      if (kind === 'PERCENT_DISCOUNT' && D(rule.discountValue).gt(100)) {
        throw fail('discountValue', 'over_100');
      }
      if (rule.freeQuantity || freeProductId || freePackagingId) {
        throw fail('freeQuantity', 'not_used');
      }
    }
  }
}

async function saveRules(
  tx: TenantTx,
  ctx: TenantContext,
  promotionId: string,
  rules: readonly RuleInput[],
): Promise<void> {
  await tx.promotionRule.createMany({
    data: rules.map((rule) => ({
      tenantId: ctx.tenantId,
      promotionId,
      productId: rule.productId ?? null,
      familyId: rule.familyId ?? null,
      packagingId: rule.packagingId ?? null,
      buyQuantity: rule.buyQuantity,
      freeProductId: rule.freeProductId ?? null,
      freePackagingId: rule.freePackagingId ?? null,
      freeQuantity: rule.freeQuantity ?? null,
      discountValue: rule.discountValue ?? null,
      isRepeatable: rule.isRepeatable ?? true,
    })),
  });
}
