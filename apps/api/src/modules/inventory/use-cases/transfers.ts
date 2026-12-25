import type { api } from '@zaki/contracts';
import { z } from 'zod';
import {
  recordAudit,
  type $Enums,
  type Prisma,
  type TenantTx,
} from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type DossierContext,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateText,
  findProducts,
  invalidField,
  notFound,
  pageOf,
  text4,
  ZERO,
  type Exact,
} from '../../catalog-colisage/index.js';
import type { InventoryDeps } from '../ports.js';
import { accessOf, requireAccess, type Access } from './access.js';
import { post, type Move } from './ledger.js';
import { lotRefOf } from './levels.js';
import { lotStrategy } from './lots/strategy.js';
import { readLines } from './operations.js';
import { splitOverLots } from './shared-calls.js';

type Transfer = z.input<typeof api.stockTransfer>;

const parts = {
  shippedBy: { select: { fullName: true } },
  receivedBy: { select: { fullName: true } },
  stockTransferLines: {
    include: { product: { include: { baseUnit: true } }, packaging: true, lot: true },
    orderBy: { lineNo: 'asc' },
  },
} satisfies Prisma.StockTransferInclude;
export type TransferRow = Prisma.StockTransferGetPayload<{ include: typeof parts }>;

const header = (row: Omit<TransferRow, 'stockTransferLines'>) => ({
  id: row.id,
  number: row.number,
  status: row.status,
  fromWarehouseId: row.fromWarehouseId,
  toWarehouseId: row.toWarehouseId,
  transferDate: dateText(row.transferDate),
  notes: row.notes,
  shippedAt: row.shippedAt?.toISOString() ?? null,
  shippedBy: row.shippedBy?.fullName ?? null,
  receivedAt: row.receivedAt?.toISOString() ?? null,
  receivedBy: row.receivedBy?.fullName ?? null,
  version: row.version,
});
const present = (row: TransferRow): Transfer => ({
  ...header(row),
  lines: row.stockTransferLines.map((line) => ({
    id: line.id,
    lineNo: line.lineNo,
    productId: line.productId,
    sku: line.product.sku,
    nameFr: line.product.nameFr,
    nameAr: line.product.nameAr,
    unitCode: line.product.baseUnit.code,
    packagingId: line.packagingId,
    packagingNameFr: line.packaging.nameFr,
    packagingNameAr: line.packaging.nameAr,
    baseQuantityPerPackaging: line.packaging.baseQuantity.toFixed(8),
    packagingQuantity: line.packagingQuantity.toFixed(4),
    quantity: line.quantity.toFixed(4),
    receivedQuantity: line.receivedQuantity.toFixed(4),
    discrepancyReason: line.discrepancyReason,
    lot: line.lot && lotRefOf(line.lot.id, line.lot.lotNumber, line.lot.expiryDate),
  })),
});

/** Someone limited to one warehouse sees what leaves it and what arrives there. */
export function seenFrom(
  access: ReadonlyMap<string, Access> | null,
): Prisma.StockTransferWhereInput {
  if (!access) return {};
  const mine = { in: [...access.keys()] };
  return { OR: [{ fromWarehouseId: mine }, { toWarehouseId: mine }] };
}
async function visible(tx: TenantTx, ctx: TenantContext): Promise<Prisma.StockTransferWhereInput> {
  const at = inDossier(ctx);
  return { dossierId: at.dossierId, ...seenFrom(await accessOf(tx, at)) };
}

export const listTransfers = (
  deps: InventoryDeps,
  query: z.output<typeof api.stockTransfers.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { warehouseId, status, q } = query;
    const rows = await tx.stockTransfer.findMany({
      where: {
        AND: [
          await visible(tx, ctx),
          { kind: 'INTER_WAREHOUSE' },
          ...(status ? [{ status }] : []),
          ...(warehouseId
            ? [{ OR: [{ fromWarehouseId: warehouseId }, { toWarehouseId: warehouseId }] }]
            : []),
          ...(q ? [{ number: { contains: q, mode: 'insensitive' as const } }] : []),
          ...(query.cursor === undefined
            ? []
            : [{ id: { lt: decodeCursor(z.uuid(), query.cursor) } }]),
        ],
      },
      include: {
        shippedBy: parts.shippedBy,
        receivedBy: parts.receivedBy,
        _count: { select: { stockTransferLines: true } },
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    return pageOf(
      rows,
      query.limit,
      (row) => ({ ...header(row), lineCount: row._count.stockTransferLines }),
      (row) => encodeCursor(row.id),
    );
  });

export const getTransfer = (deps: InventoryDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => load(tx, ctx, id));

async function load(tx: TenantTx, ctx: TenantContext, id: string): Promise<Transfer> {
  const row = await tx.stockTransfer.findFirst({
    where: { AND: [await visible(tx, ctx), { id }] },
    include: parts,
  });
  if (!row) throw notFound();
  return present(row);
}

/** Locked until the commit. */
export async function lockTransfer(
  tx: TenantTx,
  at: Pick<DossierContext, 'tenantId' | 'dossierId'>,
  id: string,
): Promise<TransferRow> {
  await tx.$queryRaw`
    SELECT id FROM stock_transfers
     WHERE tenant_id = ${at.tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
  const row = await tx.stockTransfer.findFirst({
    where: { id, dossierId: at.dossierId },
    include: parts,
  });
  if (!row) throw notFound();
  return row;
}
const inState = (row: TransferRow, version: number | null, ...allowed: $Enums.TransferStatus[]) => {
  if (version !== null && row.version !== version) throw new AppError('resource.version_conflict');
  if (!allowed.includes(row.status)) throw new AppError('resource.invalid_state');
};

// Draft --------------------------------------------------------------------------------

type Input = z.output<typeof api.stockTransfers.create.body>;

/** Checks the draft and returns its lines, ready to be stored. */
async function checkDraft(tx: TenantTx, ctx: TenantContext, input: Input) {
  const at = inDossier(ctx);
  if (input.fromWarehouseId === input.toWarehouseId) {
    throw invalidField('toWarehouseId', 'same_warehouse');
  }
  await requireAccess(tx, at, [{ warehouseId: input.fromWarehouseId, right: 'canIssue' }]);
  // The other end only has to exist: whoever sends goods need not have rights there.
  await requireAccess(tx, { ...at, userId: null }, [
    { warehouseId: input.toWarehouseId, right: null },
  ]);
  const vans = await tx.warehouse.findFirst({
    where: { id: { in: [input.fromWarehouseId, input.toWarehouseId] }, kind: 'VAN' },
  });
  if (vans) throw invalidField('toWarehouseId', 'van_has_its_own_loading');
  const lines = await readLines(tx, input.lines);
  await requireLots(tx, at.dossierId, input.lines);
  return lines.map(({ line, product, base }, index) => {
    if (!base.gt(0)) throw invalidField(`lines.${index}.quantity`, 'not_positive');
    return {
      productId: product.id,
      packagingId: line.packagingId,
      lotId: line.lotId ?? null,
      packagingQuantity: line.quantity,
      quantity: text4(base),
    };
  });
}
async function requireLots(tx: TenantTx, dossierId: string, lines: Input['lines']): Promise<void> {
  for (const [index, { lotId, productId }] of lines.entries()) {
    if (lotId === undefined) continue;
    const where = { id: lotId, dossierId, productId };
    if (!(await tx.productLot.findFirst({ where, select: { id: true } }))) {
      throw invalidField(`lines.${index}.lotId`, 'unknown');
    }
  }
}
export interface DraftLine {
  readonly productId: string;
  readonly packagingId: string;
  readonly lotId: string | null;
  readonly packagingQuantity: string;
  readonly quantity: string;
}
const storeLines = (
  tx: TenantTx,
  at: Pick<DossierContext, 'tenantId' | 'dossierId' | 'now'>,
  transferId: string,
  lines: readonly DraftLine[],
) =>
  tx.stockTransferLine.createMany({
    data: lines.map((line, index) => ({
      ...line,
      tenantId: at.tenantId,
      dossierId: at.dossierId,
      transferId,
      lineNo: index + 1,
      createdAt: at.now,
    })),
  });

export async function openTransfer(
  tx: TenantTx,
  at: DossierContext,
  input: {
    readonly kind: $Enums.TransferKind;
    readonly fromWarehouseId: string;
    readonly toWarehouseId: string;
    readonly tourId?: string | null;
    readonly notes?: string | null | undefined;
    readonly lines: readonly DraftLine[];
  },
): Promise<string> {
  const { id } = await tx.stockTransfer.create({
    data: {
      tenantId: at.tenantId,
      dossierId: at.dossierId,
      kind: input.kind,
      fromWarehouseId: input.fromWarehouseId,
      toWarehouseId: input.toWarehouseId,
      tourId: input.tourId ?? null,
      notes: input.notes ?? null,
      transferDate: dateColumn(at.fiscalDate),
      createdAt: at.now,
    },
    select: { id: true },
  });
  await storeLines(tx, at, id, input.lines);
  return id;
}

export async function createTransfer(
  input: Input,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Transfer> {
  const lines = await checkDraft(tx, ctx, input);
  const id = await openTransfer(tx, inDossier(ctx), { ...input, kind: 'INTER_WAREHOUSE', lines });
  return load(tx, ctx, id);
}

export const updateTransfer = (
  deps: InventoryDeps,
  id: string,
  input: z.output<typeof api.stockTransfers.update.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    await load(tx, ctx, id);
    const row = await lockTransfer(tx, inDossier(ctx), id);
    inState(row, input.version, 'DRAFT');
    const lines = await checkDraft(tx, ctx, input);
    await tx.stockTransferLine.deleteMany({ where: { transferId: id } });
    await storeLines(tx, inDossier(ctx), id, lines);
    await tx.stockTransfer.updateMany({
      where: { id },
      data: {
        fromWarehouseId: input.fromWarehouseId,
        toWarehouseId: input.toWarehouseId,
        notes: input.notes ?? null,
        version: { increment: 1 },
      },
    });
    return load(tx, ctx, id);
  });

export const discardTransfer = (
  deps: InventoryDeps,
  id: string,
  version: number,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    await load(tx, ctx, id);
    const row = await lockTransfer(tx, inDossier(ctx), id);
    inState(row, version, 'DRAFT');
    await requireAccess(tx, inDossier(ctx), [
      { warehouseId: row.fromWarehouseId, right: 'canIssue' },
    ]);
    await tx.stockTransfer.updateMany({
      where: { id },
      data: { status: 'DISCARDED', version: { increment: 1 } },
    });
    return load(tx, ctx, id);
  });

// On the road --------------------------------------------------------------------------

/** Holds what left one warehouse and has not reached the other. One per company, created once. */
async function transitWarehouse(tx: TenantTx, v: ValidationScope): Promise<string> {
  const where = { dossierId: v.dossierId, kind: 'TRANSIT' as const };
  const found = await tx.warehouse.findFirst({ where, select: { id: true } });
  if (found) return found.id;
  // The chain is locked, so two shipments cannot both create it.
  const { id } = await tx.warehouse.create({
    data: {
      ...where,
      tenantId: v.tenantId,
      // A code no person can type, so it never collides with theirs.
      code: '~TRANSIT',
      name: 'Transit',
      createdAt: v.now,
    },
    select: { id: true },
  });
  return id;
}

/** Each line leaves one place and enters another with the same value. The PMP does not move. */
const carry = (
  lines: readonly {
    readonly line: TransferRow['stockTransferLines'][number];
    readonly quantity: Exact;
  }[],
  from: string,
  to: string,
): Move[] =>
  lines.flatMap(({ line, quantity }) => {
    const { productId, lotId } = line;
    return [
      {
        warehouseId: from,
        productId,
        lotId,
        quantity: quantity.neg(),
        costing: { kind: 'CURRENT' },
      },
      { warehouseId: to, productId, lotId, quantity, costing: { kind: 'MIRROR' } },
    ];
  });

/** The slip names each lot that travels, so its lines are split before they are frozen. */
async function splitByLot(
  tx: TenantTx,
  v: ValidationScope,
  row: TransferRow,
): Promise<TransferRow> {
  const lines = row.stockTransferLines;
  const chosen = await lotStrategy(v.entitlements).leaving(
    tx,
    v,
    row.kind === 'VAN_LOADING' ? 'SALE' : 'MOVE',
    lines.map((line) => ({
      productId: line.productId,
      warehouseId: row.fromWarehouseId,
      quantity: D(line.quantity),
      lots: line.lotId ? [{ lotId: line.lotId, quantity: line.quantity.toFixed(4) }] : undefined,
    })),
  );
  const split = lines.map((line, index) =>
    splitOverLots(D(line.quantity), chosen[index] ?? [], index),
  );
  const isSame = lines.every(
    (line, index) => split[index]?.length === 1 && split[index][0]?.lotId === line.lotId,
  );
  if (isSame) return row;
  const products = await findProducts(
    tx,
    lines.map((line) => line.productId),
  );
  const next = lines.flatMap((line, index) =>
    (split[index] ?? []).map(({ lotId, quantity }): DraftLine => {
      const { productId } = line;
      // Whole cartons stay cartons. Half a carton of a lot is written in pieces.
      const cartons = quantity.div(D(line.packaging.baseQuantity));
      const base = products
        .find((product) => product.id === productId)
        ?.productPackagings.find((packaging) => packaging.level === 'BASE');
      const isWhole = cartons.isInteger() || !base;
      return {
        productId,
        lotId,
        packagingId: isWhole ? line.packagingId : base.id,
        packagingQuantity: text4(isWhole ? cartons : quantity),
        quantity: text4(quantity),
      };
    }),
  );
  await tx.stockTransferLine.deleteMany({ where: { transferId: row.id } });
  await storeLines(tx, v, row.id, next);
  return lockTransfer(tx, v, row.id);
}

export async function shipTransfer(
  deps: InventoryDeps,
  tx: TenantTx,
  v: ValidationScope,
  id: string,
  version: number | null,
): Promise<TransferRow> {
  const draft = await lockTransfer(tx, v, id);
  inState(draft, version, 'DRAFT');
  await requireAccess(tx, v, [{ warehouseId: draft.fromWarehouseId, right: 'canIssue' }]);
  const row = await splitByLot(tx, v, draft);
  await requireAccess(tx, { ...v, userId: null }, [
    { warehouseId: row.toWarehouseId, right: null },
  ]);
  const date = v.fiscalDate;
  const legal = await deps.fiscal.allocateNumber(tx, v, {
    documentType: 'STOCK_TRANSFER',
    issueDate: date,
  });
  const types = {
    INTER_WAREHOUSE: 'TRANSFER_OUT',
    VAN_LOADING: 'VAN_LOADING',
    VAN_RETURN: 'VAN_UNLOADING',
  } as const;
  await post(
    deps,
    tx,
    v,
    { type: types[row.kind], date, link: { transferId: id } },
    carry(
      row.stockTransferLines.map((line) => ({ line, quantity: D(line.quantity) })),
      row.fromWarehouseId,
      await transitWarehouse(tx, v),
    ),
  );
  await tx.stockTransfer.updateMany({
    where: { id },
    data: {
      status: 'IN_TRANSIT',
      transferDate: dateColumn(date),
      number: legal.number,
      seriesId: legal.seriesId,
      numberValue: legal.numberValue,
      shippedAt: v.now,
      shippedById: v.userId,
      version: { increment: 1 },
    },
  });
  return lockTransfer(tx, v, id);
}

export interface Arrival {
  readonly lineId: string;
  readonly quantity: string;
  readonly discrepancyReason?: string | undefined;
}

/** What happens to goods that did not arrive. `SEND_BACK`: they never left, or came home. */
export type Missing = 'KEEP_OPEN' | 'WRITE_OFF' | 'SEND_BACK';

export async function receiveTransfer(
  deps: InventoryDeps,
  tx: TenantTx,
  v: ValidationScope,
  id: string,
  input: {
    readonly version: number | null;
    readonly lines: readonly Arrival[];
    readonly missing: Missing;
  },
): Promise<TransferRow> {
  const row = await lockTransfer(tx, v, id);
  inState(row, input.version, 'IN_TRANSIT', 'PARTIALLY_RECEIVED');
  await requireAccess(tx, v, [{ warehouseId: row.toWarehouseId, right: 'canReceive' }]);
  const given = new Map(input.lines.map((line, index) => [line.lineId, { ...line, index }]));
  if (given.size !== input.lines.length) throw invalidField('lines', 'repeated');

  const lines = row.stockTransferLines.map((line) => {
    const arrival = given.get(line.id);
    given.delete(line.id);
    const quantity = arrival ? D(arrival.quantity) : ZERO;
    const open = D(line.quantity).minus(D(line.receivedQuantity));
    if (arrival && quantity.gt(open)) {
      throw invalidField(`lines.${arrival.index}.quantity`, 'more_than_sent');
    }
    if (!line.product.baseUnit.allowsDecimals && !quantity.isInteger()) {
      throw invalidField(`lines.${arrival?.index ?? 0}.quantity`, 'not_whole');
    }
    const reason = arrival?.discrepancyReason ?? line.discrepancyReason;
    return { line, quantity, reason, missing: open.minus(quantity) };
  });
  const [stranger] = given.values();
  if (stranger) throw invalidField(`lines.${stranger.index}.lineId`, 'unknown');

  const arrived = lines.filter(({ quantity }) => quantity.gt(0));
  const absent = lines.filter(({ missing }) => missing.gt(0));
  const lost = input.missing === 'WRITE_OFF' ? absent : [];
  const back = input.missing === 'SEND_BACK' ? absent : [];
  if (arrived.length === 0 && lost.length === 0 && back.length === 0)
    throw invalidField('lines', 'nothing_received');
  const unexplained = lost.filter(({ reason }) => !reason);
  if (unexplained.length > 0) {
    throw new AppError('request.invalid', {
      fields: unexplained.map(({ line }) => ({
        path: `lines.${line.lineNo - 1}.discrepancyReason`,
        code: 'required',
      })),
    });
  }

  const date = v.fiscalDate;
  const link = { transferId: id };
  const transit = await transitWarehouse(tx, v);
  if (arrived.length + back.length > 0) {
    await post(deps, tx, v, { type: 'TRANSFER_IN', date, link }, [
      ...carry(arrived, transit, row.toWarehouseId),
      ...carry(
        back.map(({ line, missing }) => ({ line, quantity: missing })),
        transit,
        row.fromWarehouseId,
      ),
    ]);
  }
  if (lost.length > 0) {
    const reason = [...new Set(lost.map((line) => line.reason))].join(' ; ');
    await post(
      deps,
      tx,
      v,
      { type: 'LOSS', date, link, reason },
      lost.map(({ line, missing }) => ({
        warehouseId: transit,
        productId: line.productId,
        lotId: line.lotId,
        quantity: missing.neg(),
        costing: { kind: 'CURRENT' },
      })),
    );
  }
  for (const { line, quantity, reason } of lines) {
    if (quantity.isZero() && reason === line.discrepancyReason) continue;
    await tx.stockTransferLine.updateMany({
      where: { id: line.id },
      data: { receivedQuantity: { increment: text4(quantity) }, discrepancyReason: reason },
    });
  }
  const done = input.missing !== 'KEEP_OPEN' || lines.every(({ missing }) => missing.isZero());
  await tx.stockTransfer.updateMany({
    where: { id },
    data: {
      status: done ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
      ...(done ? { receivedAt: v.now, receivedById: v.userId } : {}),
      version: { increment: 1 },
    },
  });
  return lockTransfer(tx, v, id);
}

const recorded = async (tx: TenantTx, ctx: TenantContext, action: string, row: TransferRow) => {
  await recordAudit(tx, ctx, {
    action,
    entityType: 'stock_transfer',
    entityId: row.id,
    after: { number: row.number, status: row.status },
  });
  return present(row);
};

export async function ship(
  deps: InventoryDeps,
  id: string,
  version: number,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Transfer> {
  await load(tx, ctx, id);
  const v = await deps.audit.begin(tx, inDossier(ctx));
  const row = await shipTransfer(deps, tx, v, id, version);
  return recorded(tx, ctx, 'inventory.transfer.shipped', row);
}
export async function receive(
  deps: InventoryDeps,
  id: string,
  input: z.output<typeof api.stockTransfers.receive.body>,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<Transfer> {
  await load(tx, ctx, id);
  const v = await deps.audit.begin(tx, inDossier(ctx));
  const row = await receiveTransfer(deps, tx, v, id, {
    ...input,
    missing: input.close ? 'WRITE_OFF' : 'KEEP_OPEN',
  });
  return recorded(tx, ctx, 'inventory.transfer.received', row);
}
