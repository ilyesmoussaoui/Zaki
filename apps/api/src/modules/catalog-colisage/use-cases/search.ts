import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import type { TenantContext } from '../../../platform/kernel/index.js';
import { barcodeSpellings } from '../domain/barcode.js';
import { text4 } from '../domain/decimal.js';
import type { CatalogDeps } from '../ports.js';
import { presentBase } from '../presenter.js';
import * as repo from '../repository.js';
import { notFound } from '../support.js';
import { resolveLines, termsOf } from './quote.js';

type Hit = z.input<typeof api.productHit>;

export const searchProducts = (
  deps: CatalogDeps,
  query: z.output<typeof api.products.search.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const rows = await repo.searchProducts(tx, query.q, query.limit);
    return { items: await hits(deps, tx, ctx, rows, query.clientId ?? null) };
  });

export const lookupBarcode = (
  deps: CatalogDeps,
  code: string,
  clientId: string | undefined,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const found = await repo.findPackagingByBarcode(tx, barcodeSpellings(code));
    const row = found && (await repo.findProduct(tx, found.productId));
    // A blocked product is found, so that the screen can say why it cannot be sold.
    if (!row || row.status === 'ARCHIVED') throw notFound();
    const [product] = await hits(deps, tx, ctx, [row], clientId ?? null);
    if (!product) throw notFound();
    return { packagingId: found.packagingId, product };
  });

async function hits(
  deps: CatalogDeps,
  tx: TenantTx,
  ctx: TenantContext,
  rows: readonly repo.ProductRow[],
  clientId: string | null,
): Promise<Hit[]> {
  if (rows.length === 0) return [];
  const stock = await deps.stock.read(
    tx,
    ctx,
    rows.map((row) => row.id),
  );
  const rates = await deps.tva.on(tx, ctx.fiscalDate);
  // Prices of one unit of the packaging a sale starts with.
  const prices = new Map(
    (
      await resolveLines(deps, tx, ctx, {
        ...(await termsOf(deps, tx, ctx, clientId)),
        date: ctx.fiscalDate,
        lines: rows
          .filter((row) => row.status === 'ACTIVE')
          .flatMap((row) => {
            const start =
              row.productPackagings.find((k) => k.isSalesDefault) ?? row.productPackagings[0];
            return start ? [{ productId: row.id, packagingId: start.id, quantity: '1' }] : [];
          }),
      })
    ).map((line) => [line.product.id, line]),
  );
  const seesCost = ctx.can('inventory.cost.read');
  return rows.map((row) => {
    const own = stock.get(row.id);
    const line = prices.get(row.id);
    return {
      ...presentBase(row, rates),
      stock: (own?.levels ?? [])
        .filter((level) => !level.onHand.isZero() || !level.reserved.isZero())
        .map((level) => ({
          warehouseId: level.warehouseId,
          onHand: text4(level.onHand),
          reserved: text4(level.reserved),
          available: text4(level.onHand.minus(level.reserved)),
        })),
      price: line?.unitPriceHt
        ? {
            packagingId: line.packaging.id,
            unitPriceHt: text4(line.unitPriceHt),
            discountRate: text4(line.discountRate),
            rule: line.rule,
          }
        : null,
      pmp: seesCost && own?.pmp ? text4(own.pmp) : null,
    };
  });
}
