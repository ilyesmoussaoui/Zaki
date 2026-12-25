import type { api } from '@zaki/contracts';
import { z } from 'zod';
import {
  Prisma,
  recordAudit,
  type $Enums,
  type TenantTx,
} from '../../../../platform/database/index.js';
import {
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateOrNull,
  dateText,
  invalidField,
  matchesText,
  notFound,
  pageOf,
  round4,
  text4,
} from '../../../catalog-colisage/index.js';
import type { InventoryDeps } from '../../ports.js';
import { accessOf } from '../access.js';
import { lotStockSql } from './stock.js';

type Lot = z.input<typeof api.lot>;
type Alert = z.infer<typeof api.expiryAlert>;

/** Days before the end at which a lot changes group. */
const ALERTS = [
  ['D30', 30],
  ['D60', 60],
  ['D90', 90],
] as const satisfies readonly (readonly [Alert, number])[];
export const alertOf = (daysLeft: number | null): Alert | null => {
  if (daysLeft === null) return null;
  if (daysLeft < 0) return 'EXPIRED';
  return ALERTS.find(([, days]) => daysLeft <= days)?.[0] ?? null;
};

interface LotRow {
  id: string;
  lot_number: string;
  product_id: string;
  sku: string;
  name_fr: string;
  name_ar: string | null;
  unit_code: string;
  supplier_id: string | null;
  supplier_name: string | null;
  production_date: Date | null;
  expiry_date: Date | null;
  days_left: number | null;
  status: $Enums.LotStatus;
  blocked_reason: string | null;
  on_hand: Prisma.Decimal;
  pmp: Prisma.Decimal | null;
  places: { warehouseId: string; onHand: string }[] | null;
}

/** Lots of the company with the stock the user may see. Goods in transit are in no warehouse. */
async function lotRows(
  tx: TenantTx,
  ctx: TenantContext,
  conditions: readonly Prisma.Sql[],
  limit: number,
  warehouseId?: string,
): Promise<LotRow[]> {
  const at = inDossier(ctx);
  const access = await accessOf(tx, at.userId);
  if (warehouseId && access && !access.has(warehouseId)) throw notFound();
  const visible = warehouseId ? [warehouseId] : access ? [...access.keys()] : null;
  const stock = lotStockSql(at, [
    visible
      ? Prisma.sql`l.warehouse_id = ANY(${visible}::uuid[])`
      : Prisma.sql`w.kind <> 'TRANSIT'`,
  ]);
  return tx.$queryRaw<LotRow[]>`
    WITH stock AS (
      SELECT lot_id, sum(quantity) AS on_hand,
             jsonb_agg(jsonb_build_object('warehouseId', warehouse_id, 'onHand', quantity::numeric(18, 4)::text)
                       ORDER BY warehouse_id) FILTER (WHERE quantity > 0) AS places
        FROM (${stock}) s WHERE lot_id IS NOT NULL GROUP BY lot_id)
    SELECT b.id, b.lot_number, b.product_id, p.sku, p.name_fr, p.name_ar, u.code AS unit_code,
           b.supplier_id, f.legal_name AS supplier_name, b.production_date, b.expiry_date,
           b.expiry_date - ${at.fiscalDate}::date AS days_left, b.status, b.blocked_reason,
           coalesce(s.on_hand, 0) AS on_hand, c.pmp, s.places
      FROM product_lots b
      JOIN products p ON p.tenant_id = b.tenant_id AND p.id = b.product_id
      JOIN units u ON u.tenant_id = p.tenant_id AND u.id = p.base_unit_id
      LEFT JOIN partners f ON f.tenant_id = b.tenant_id AND f.id = b.supplier_id
      LEFT JOIN product_costs c ON c.tenant_id = b.tenant_id AND c.dossier_id = b.dossier_id
            AND c.product_id = b.product_id
      LEFT JOIN stock s ON s.lot_id = b.id
     WHERE ${Prisma.join(
       [
         Prisma.sql`b.tenant_id = ${at.tenantId}::uuid`,
         Prisma.sql`b.dossier_id = ${at.dossierId}::uuid`,
         ...conditions,
       ],
       ' AND ',
     )}
     ORDER BY coalesce(b.expiry_date, 'infinity'), b.id LIMIT ${limit}`;
}

const present =
  (seesCost: boolean) =>
  (row: LotRow): Lot => ({
    id: row.id,
    lotNumber: row.lot_number,
    productId: row.product_id,
    sku: row.sku,
    nameFr: row.name_fr,
    nameAr: row.name_ar,
    unitCode: row.unit_code,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    productionDate: dateOrNull(row.production_date),
    expiryDate: dateOrNull(row.expiry_date),
    daysLeft: row.days_left,
    alert: alertOf(row.days_left),
    status: row.status,
    statusReason: row.blocked_reason,
    onHand: row.on_hand.toFixed(4),
    value: seesCost ? text4(round4(D(row.on_hand).mul(D(row.pmp ?? '0')))) : null,
    warehouses: row.places ?? [],
  });
const seesCost = (ctx: TenantContext) => ctx.can('inventory.cost.read');

/** The same groups as `alertOf`, for a filter. */
function within(alert: Alert | 'any', today: string): Prisma.Sql {
  const from = Prisma.sql`b.expiry_date - ${today}::date`;
  if (alert === 'EXPIRED') return Prisma.sql`${from} < 0`;
  if (alert === 'any') return Prisma.sql`${from} <= 90`;
  const at = ALERTS.findIndex(([name]) => name === alert);
  const after = ALERTS[at - 1]?.[1] ?? -1;
  return Prisma.sql`${from} > ${after}::int AND ${from} <= ${ALERTS[at]?.[1] ?? 90}::int`;
}

export const listLots = (
  deps: InventoryDeps,
  query: z.output<typeof api.lots.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const conditions: Prisma.Sql[] = [];
    if (query.show === 'stock') conditions.push(Prisma.sql`s.on_hand > 0`);
    if (query.productId) conditions.push(Prisma.sql`b.product_id = ${query.productId}::uuid`);
    if (query.status) conditions.push(Prisma.sql`b.status = ${query.status}::lot_status`);
    if (query.alert) conditions.push(within(query.alert, ctx.fiscalDate));
    if (query.q) {
      const start = `${query.q.toUpperCase().replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push(Prisma.sql`(b.lot_number LIKE ${start} OR ${matchesText(query.q)})`);
    }
    if (query.cursor !== undefined) {
      const [day, id] = decodeCursor(z.tuple([z.string(), z.uuid()]), query.cursor);
      conditions.push(
        Prisma.sql`(coalesce(b.expiry_date, 'infinity'), b.id) > (${day}::date, ${id}::uuid)`,
      );
    }
    const rows = await lotRows(tx, ctx, conditions, query.limit + 1, query.warehouseId);
    return pageOf(rows, query.limit, present(seesCost(ctx)), (row) =>
      encodeCursor([dateOrNull(row.expiry_date) ?? 'infinity', row.id]),
    );
  });

export const expiring = (
  deps: InventoryDeps,
  warehouseId: string | undefined,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const rows = await lotRows(
      tx,
      ctx,
      [Prisma.sql`s.on_hand > 0`, within('any', ctx.fiscalDate)],
      // Every one of them: the figures must be complete.
      2_000_000,
      warehouseId,
    );
    const alerts = (['EXPIRED', 'D30', 'D60', 'D90'] as const).map((alert) => {
      const own = rows.filter((row) => alertOf(row.days_left) === alert);
      const value = own.reduce(
        (sum, row) => sum.plus(D(row.on_hand).mul(D(row.pmp ?? '0'))),
        D('0'),
      );
      return {
        alert,
        lots: own.length,
        products: new Set(own.map((row) => row.product_id)).size,
        value: seesCost(ctx) ? text4(round4(value)) : null,
      };
    });
    return { alerts };
  });

export const getLot = (deps: InventoryDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => load(tx, ctx, id));

async function load(tx: TenantTx, ctx: TenantContext, id: string): Promise<Lot> {
  const [row] = await lotRows(tx, ctx, [Prisma.sql`b.id = ${id}::uuid`], 1);
  if (!row) throw notFound();
  return present(seesCost(ctx))(row);
}

// Tracing ------------------------------------------------------------------------------

interface PartyRow {
  is_sale: boolean;
  document_id: string | null;
  document_type: string | null;
  number: string | null;
  date: Date;
  partner_id: string | null;
  partner_name: string | null;
  phone: string | null;
  quantity: Prisma.Decimal;
}

/**
 * For a recall: who delivered the lot, and which client still holds how much of it. A return is
 * taken off the delivery it came from, found through the links between the lines.
 */
export const traceLot = (deps: InventoryDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const lot = await load(tx, ctx, id);
    const { tenantId } = ctx;
    const rows = await tx.$queryRaw<PartyRow[]>`
      WITH RECURSIVE moved AS (
        SELECT m.*, o.type, o.operation_date, o.number AS own_number, o.sales_document_id,
               o.purchase_document_id
          FROM stock_movements m
          JOIN stock_operations o ON o.tenant_id = m.tenant_id AND o.id = m.operation_id
         WHERE m.tenant_id = ${tenantId}::uuid AND m.lot_id = ${id}::uuid AND m.quantity <> 0),
      back AS (
        SELECT m.id, m.sales_line_id AS line_id, m.quantity FROM moved m WHERE m.type = 'SALE_RETURN'
        UNION ALL
        SELECT b.id, k.source_line_id, b.quantity FROM back b
          JOIN sales_line_links k ON k.tenant_id = ${tenantId}::uuid AND k.target_line_id = b.line_id),
      sold AS (
        SELECT m.sales_document_id, m.operation_date,
               -m.quantity - coalesce((SELECT sum(b.quantity) FROM back b WHERE b.line_id = m.sales_line_id), 0) AS quantity
          FROM moved m WHERE m.type = 'SALE_ISSUE')
      SELECT true AS is_sale, d.id AS document_id, d.type::text AS document_type, d.number,
             min(s.operation_date) AS date, p.id AS partner_id, p.legal_name AS partner_name, p.phone,
             sum(s.quantity) AS quantity
        FROM sold s
        JOIN sales_documents d ON d.tenant_id = ${tenantId}::uuid AND d.id = s.sales_document_id
        JOIN partners p ON p.tenant_id = d.tenant_id AND p.id = d.partner_id
       GROUP BY d.id, d.type, d.number, p.id, p.legal_name, p.phone HAVING sum(s.quantity) > 0
      UNION ALL
      SELECT false, d.id, coalesce(d.type::text, m.type::text), coalesce(d.number, m.own_number),
             m.operation_date, p.id, p.legal_name, p.phone, sum(m.quantity)
        FROM moved m
        LEFT JOIN purchase_documents d ON d.tenant_id = m.tenant_id AND d.id = m.purchase_document_id
        LEFT JOIN partners p ON p.tenant_id = d.tenant_id AND p.id = d.partner_id
       WHERE m.type IN ('PURCHASE_RECEIPT', 'OPENING')
       GROUP BY d.id, d.type, m.type, d.number, m.own_number, m.operation_date, p.id, p.legal_name, p.phone
       ORDER BY date, number`;
    const parties = (isSale: boolean) =>
      rows
        .filter((row) => row.is_sale === isSale)
        .map((row) => ({
          documentId: row.document_id,
          documentType: row.document_type,
          number: row.number,
          date: dateText(row.date),
          partnerId: row.partner_id,
          partnerName: row.partner_name,
          phone: row.phone,
          quantity: row.quantity.toFixed(4),
        }));
    return { lot, received: parties(false), delivered: parties(true) };
  });

// Changes ------------------------------------------------------------------------------

async function change(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  action: string,
  reason: string,
  data: (before: Lot) => Prisma.ProductLotUpdateManyMutationInput,
): Promise<Lot> {
  await tx.$queryRaw`
    SELECT id FROM product_lots
     WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
  const before = await load(tx, ctx, id);
  await tx.productLot.updateMany({ where: { id }, data: data(before) });
  const after = await load(tx, ctx, id);
  const facts = ({ productionDate, expiryDate, status }: Lot) => ({
    productionDate,
    expiryDate,
    status,
  });
  await recordAudit(tx, ctx, {
    action,
    entityType: 'product_lot',
    entityId: id,
    reason,
    before: facts(before),
    after: facts(after),
  });
  return after;
}

export const updateLot = (
  deps: InventoryDeps,
  id: string,
  { reason, ...input }: z.output<typeof api.lots.update.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, (tx) =>
    change(tx, ctx, id, 'inventory.lot.dates_changed', reason, (before) => {
      const productionDate =
        input.productionDate === undefined ? before.productionDate : input.productionDate;
      const expiryDate = input.expiryDate === undefined ? before.expiryDate : input.expiryDate;
      if (productionDate !== null && expiryDate !== null && expiryDate < productionDate) {
        throw invalidField('expiryDate', 'before_production');
      }
      return {
        productionDate: productionDate && dateColumn(productionDate),
        expiryDate: expiryDate && dateColumn(expiryDate),
        // Alerts start again from the new date.
        alertedDays: null,
      };
    }),
  );

export const setLotStatus = (
  deps: InventoryDeps,
  id: string,
  { status, reason }: z.output<typeof api.lots.setStatus.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, (tx) =>
    change(tx, ctx, id, 'inventory.lot.status_changed', reason, () => ({
      status,
      blockedReason: status === 'AVAILABLE' ? null : reason,
    })),
  );
