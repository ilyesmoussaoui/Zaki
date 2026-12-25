import { api } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { ok, type Customer, type World } from './world.js';

/** The first warehouse, or a new one with this code. */
export async function warehouse(w: World, c: Customer, code?: string): Promise<string> {
  if (code !== undefined) {
    return ok(await c.call(api.warehouses.create, { body: { code, name: code } })).id;
  }
  const { items } = ok(await c.call(api.warehouses.list));
  const [first] = items;
  if (!first) throw new Error('A new company has a warehouse');
  return first.id;
}

/** A product sold by the piece, in packs of 6 and cartons of 24. */
export async function goods(c: Customer, more: Record<string, unknown> = {}) {
  const { items } = ok(await c.call(api.units.list));
  const piece = items.find((unit) => unit.code === 'PCE');
  return ok(
    await c.call(api.products.create, {
      body: {
        sku: `P${randomUUID().slice(0, 8)}`,
        nameFr: 'Eau minérale 1,5 L',
        nameAr: 'ماء معدني',
        baseUnitId: piece?.id,
        tvaCode: 'TVA19',
        packagings: [
          { level: 'BASE', nameFr: 'Bouteille', containsQuantity: '1' },
          { level: 'INNER', nameFr: 'Pack', containsQuantity: '6' },
          { level: 'CARTON', nameFr: 'Carton', containsQuantity: '4', isSalesDefault: true },
        ],
        ...more,
      },
    }),
  );
}

export async function partner(w: World, c: Customer, more: Record<string, unknown> = {}) {
  const id = randomUUID();
  await w.t.insert('partners', {
    id,
    tenant_id: c.tenantId,
    code: id.slice(0, 8),
    legal_name: 'SARL Essai',
    is_customer: true,
    is_supplier: true,
    ...more,
  });
  return id;
}

/** Drafts of the documents that cause movements. Their own modules are not part of these tests. */
async function document(
  w: World,
  c: Customer,
  kind: 'sales' | 'purchase',
  type: string,
  productIds: readonly string[],
) {
  const id = randomUUID();
  const where = { tenant_id: c.tenantId, dossier_id: c.dossierId };
  await w.t.insert(`${kind}_documents`, {
    ...where,
    id,
    type,
    issue_date: '2026-06-15',
    partner_id: await partner(w, c),
    ...(kind === 'purchase' ? { currency_code: 'DZD' } : {}),
  });
  const lines: string[] = [];
  for (const productId of productIds) {
    const lineId = randomUUID();
    lines.push(lineId);
    await w.t.insert(`${kind}_document_lines`, {
      ...where,
      id: lineId,
      document_id: id,
      line_no: lines.length,
      product_id: productId,
      description: 'Eau',
      packaging_quantity: '1',
      quantity: '1',
      unit_price_ht: '1',
      line_ht: '1',
      tva_code: 'TVA19',
      tva_rate: '19',
    });
  }
  return { id, lines };
}
export const salesDocument = (
  w: World,
  c: Customer,
  productIds: readonly string[],
  type: 'BC' | 'BL' = 'BL',
) => document(w, c, 'sales', type, productIds);
export const purchaseDocument = (w: World, c: Customer, productIds: readonly string[]) =>
  document(w, c, 'purchase', 'BON_RECEPTION', productIds);
