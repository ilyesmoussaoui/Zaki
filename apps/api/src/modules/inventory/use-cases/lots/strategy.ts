import { isOpen, type EntitlementSnapshot } from '@zaki/contracts';
import type { TenantTx } from '../../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateOrNull,
  dateText,
  invalidField,
  text4,
  ZERO,
  type Exact,
} from '../../../catalog-colisage/index.js';
import type { LotQuantity, NewLot } from '../../contract.js';
import { activeReservations, returnableLots, type Company } from '../../repository.js';
import { readLotStock, type LotStock } from './stock.js';

/**
 * Why goods leave. `SALE`: to a client or a van, so only what may be sold. `MOVE`: to another
 * depot, sellable goods first. `REMOVE`: loss or return to the supplier, oldest first.
 */
export type Leaving = 'SALE' | 'MOVE' | 'REMOVE';
export interface LeavingLine {
  readonly productId: string;
  readonly warehouseId: string;
  readonly quantity: Exact;
  /** What the user chose. The rest is chosen here. */
  readonly lots?: readonly LotQuantity[] | undefined;
  readonly reservedLineId?: string | null | undefined;
}
export interface ReturningLine {
  readonly originalLineId: string;
  readonly quantity: Exact;
  readonly lots?: readonly LotQuantity[] | undefined;
}
export interface ArrivingLine {
  readonly productId: string;
  readonly quantity: Exact;
  readonly lots?: readonly NewLot[] | undefined;
}
/** Per line, in the order of the lines. What the lots do not cover has no lot. */
type Chosen = readonly (readonly LotQuantity[])[];

export interface LotStrategy {
  leaving(
    tx: TenantTx,
    at: DossierContext,
    why: Leaving,
    lines: readonly LeavingLine[],
  ): Promise<Chosen>;
  /** Goods back from a client go to the lots they came from. */
  returning(tx: TenantTx, at: DossierContext, lines: readonly ReturningLine[]): Promise<Chosen>;
  arriving(
    tx: TenantTx,
    at: DossierContext,
    lines: readonly ArrivingLine[],
    supplierId: string | null,
  ): Promise<Chosen>;
  /** On hand, but expired or blocked, per product. */
  unsellable(
    tx: TenantTx,
    at: DossierContext,
    request: { readonly warehouseId: string; readonly productIds: readonly string[] },
  ): Promise<ReadonlyMap<string, Exact>>;
}

/** What runs when the customer does not have the module: goods without lots, as if none existed. */
const withoutLots: LotStrategy = {
  leaving: async (_tx, _at, _why, lines) => lines.map(() => []),
  returning: async (_tx, _at, lines) => lines.map(() => []),
  arriving: async (_tx, _at, lines) => lines.map(() => []),
  unsellable: async () => new Map(),
};

export const lotStrategy = (rights: EntitlementSnapshot): LotStrategy =>
  isOpen({ module: 'batch_fefo' }, rights) ? firstExpiredFirstOut : withoutLots;

const blocksExpired = (at: DossierContext) =>
  isOpen({ flag: 'block_expired_batches' }, at.entitlements);

/** Goods may still be sold on the day they expire. */
export const isExpired = (lot: { readonly expiryDate: string | null }, today: string): boolean =>
  lot.expiryDate !== null && lot.expiryDate < today;

/** Lots of one group are used up before those of the next. Null: not for this purpose. */
function groupOf(lot: LotStock, why: Leaving, at: DossierContext): number | null {
  if (why === 'REMOVE') return 0;
  const isFree = lot.status === 'AVAILABLE';
  if (isFree && !isExpired(lot, at.fiscalDate)) return 0;
  if (why === 'MOVE') return 1;
  return isFree && !blocksExpired(at) ? 1 : null;
}

const firstExpiredFirstOut: LotStrategy = {
  async leaving(tx, at, why, lines) {
    if (lines.length === 0) return [];
    const stock = await readLotStock(tx, at, {
      warehouseIds: lines.map((line) => line.warehouseId),
      productIds: lines.map((line) => line.productId),
    });
    await checkChosen(tx, at, why, lines);
    // One pool for the whole document: two lines of one product must not take the same goods.
    const left = new Map(
      stock.map((lot) => [lot, why === 'REMOVE' ? lot.quantity : lot.quantity.minus(lot.reserved)]),
    );
    const own = await reservedLots(tx, lines);
    const chosen = lines.map((line) => {
      const parts = new Map<string, Exact>();
      const here = stock.filter(
        (lot) => lot.productId === line.productId && lot.warehouseId === line.warehouseId,
      );
      let rest = line.quantity;
      const take = (lot: LotStock | undefined, lotId: string, quantity: Exact) => {
        if (!quantity.gt(0)) return;
        parts.set(lotId, (parts.get(lotId) ?? ZERO).plus(quantity));
        rest = rest.minus(quantity);
        if (lot) left.set(lot, (left.get(lot) ?? ZERO).minus(quantity));
      };
      const available = (lot: LotStock) => left.get(lot) ?? ZERO;
      for (const { lotId, quantity } of line.lots ?? []) {
        take(
          here.find((lot) => lot.lotId === lotId),
          lotId,
          D(quantity),
        );
      }
      // The order set these aside, so they are free for this line only.
      for (const promised of own.get(line.reservedLineId ?? '') ?? []) {
        const lot = here.find((row) => row.lotId === promised.lotId);
        if (!lot || groupOf(lot, why, at) === null) continue;
        left.set(lot, available(lot).plus(promised.quantity));
        take(lot, promised.lotId, least(rest, promised.quantity, available(lot)));
      }
      for (const group of [0, 1]) {
        for (const lot of here) {
          if (lot.lotId === null || groupOf(lot, why, at) !== group) continue;
          take(lot, lot.lotId, least(rest, available(lot)));
        }
      }
      return { line, here, rest, parts };
    });
    await refuseUnsellable(tx, at, chosen, left);
    return chosen.map(({ parts }) =>
      [...parts].map(([lotId, quantity]) => ({ lotId, quantity: text4(quantity) })),
    );
  },

  async returning(tx, _at, lines) {
    const origins = await returnableLots(
      tx,
      lines.map((line) => line.originalLineId),
    );
    return lines.map((line) => {
      if (line.lots?.length) return line.lots;
      let rest = line.quantity;
      return (origins.get(line.originalLineId) ?? []).flatMap((lot) => {
        const quantity = least(rest, lot.quantity);
        if (!quantity.gt(0)) return [];
        rest = rest.minus(quantity);
        return [{ lotId: lot.lotId, quantity: text4(quantity) }];
      });
    });
  },

  async arriving(tx, at, lines, supplierId) {
    const products = new Map(
      (
        await tx.product.findMany({
          where: { id: { in: lines.map((line) => line.productId) } },
          select: { id: true, sku: true, tracksLots: true, shelfLifeDays: true },
        })
      ).map((row) => [row.id, row]),
    );
    const chosen: LotQuantity[][] = [];
    for (const line of lines) {
      const product = products.get(line.productId);
      if (!product) throw new AppError('resource.not_found');
      const lots = line.lots ?? [];
      const covered = lots.reduce((sum, lot) => sum.plus(D(lot.quantity)), ZERO);
      const missing = () =>
        new AppError('inventory.lot_required', {
          params: { sku: product.sku },
          fields: [{ path: `products.${product.id}`, code: 'lot_required' }],
        });
      if (product.tracksLots && covered.lt(line.quantity)) throw missing();
      const known: LotQuantity[] = [];
      for (const lot of lots) {
        const expiresOn = lot.expiresOn ?? endOfLife(lot.manufacturedOn, product.shelfLifeDays);
        const opened = await openLot(tx, at, {
          ...lot,
          expiresOn,
          productId: product.id,
          supplierId,
        });
        if (opened === null || (product.tracksLots && opened.expiresOn === null)) throw missing();
        known.push({ lotId: opened.id, quantity: lot.quantity });
      }
      chosen.push(known);
    }
    return chosen;
  },

  async unsellable(tx, at, { warehouseId, productIds }) {
    const sums = new Map<string, Exact>();
    for (const lot of await readLotStock(tx, at, { warehouseIds: [warehouseId], productIds })) {
      if (lot.lotId === null || groupOf(lot, 'SALE', at) !== null) continue;
      sums.set(lot.productId, (sums.get(lot.productId) ?? ZERO).plus(lot.quantity));
    }
    return sums;
  },
};

const least = (first: Exact, ...others: readonly Exact[]): Exact =>
  others.reduce((least, next) => (next.lt(least) ? next : least), first);

export const addDays = (day: string, days: number): string => {
  const date = dateColumn(day);
  date.setUTCDate(date.getUTCDate() + days);
  return dateText(date);
};
const endOfLife = (madeOn: string | null, shelfLifeDays: number | null): string | null =>
  madeOn !== null && shelfLifeDays !== null ? addDays(madeOn, shelfLifeDays) : null;

/** A lot typed by a user must be of that product, and may be sold when it is for a sale. */
async function checkChosen(
  tx: TenantTx,
  at: DossierContext,
  why: Leaving,
  lines: readonly LeavingLine[],
): Promise<void> {
  const ids = lines.flatMap((line) => (line.lots ?? []).map((lot) => lot.lotId));
  if (ids.length === 0) return;
  const known = new Map(
    (await tx.productLot.findMany({ where: { id: { in: ids }, dossierId: at.dossierId } })).map(
      (row) => [row.id, row],
    ),
  );
  for (const [index, line] of lines.entries()) {
    for (const { lotId } of line.lots ?? []) {
      const lot = known.get(lotId);
      if (lot?.productId !== line.productId) throw invalidField(`lines.${index}.lots`, 'unknown');
      if (why !== 'SALE') continue;
      if (lot.status !== 'AVAILABLE') {
        throw new AppError('inventory.lot_blocked', { params: { lot: lot.lotNumber } });
      }
      const expiryDate = dateOrNull(lot.expiryDate);
      if (blocksExpired(at) && expiryDate !== null && isExpired({ expiryDate }, at.fiscalDate)) {
        throw new AppError('inventory.lot_expired', { params: { lot: lot.lotNumber, expiryDate } });
      }
    }
  }
}

/**
 * What the lots did not cover leaves without a lot, which is right for goods that have none. When
 * expired or blocked lots are all that is left, the total would hide it, so it is refused here.
 */
async function refuseUnsellable(
  tx: TenantTx,
  at: DossierContext,
  chosen: readonly {
    readonly line: LeavingLine;
    readonly here: readonly LotStock[];
    readonly rest: Exact;
  }[],
  left: ReadonlyMap<LotStock, Exact>,
): Promise<void> {
  if (isOpen({ flag: 'allow_negative_stock' }, at.entitlements)) return;
  const needs = new Map<string, { here: readonly LotStock[]; rest: Exact; productId: string }>();
  for (const { line, here, rest } of chosen) {
    const key = `${line.warehouseId} ${line.productId}`;
    const sum = needs.get(key)?.rest ?? ZERO;
    needs.set(key, { here, rest: sum.plus(rest), productId: line.productId });
  }
  for (const { here, rest, productId } of needs.values()) {
    const loose = here.find((lot) => lot.lotId === null)?.quantity ?? ZERO;
    if (!rest.gt(loose)) continue;
    const stuck = here
      .filter((lot) => lot.lotId !== null && groupOf(lot, 'SALE', at) === null)
      .reduce((sum, lot) => sum.plus(left.get(lot) ?? ZERO), ZERO);
    // Nothing is held back: the goods are simply not there, and the ledger says so.
    if (!stuck.gt(0)) continue;
    const { sku } = await tx.product.findFirstOrThrow({
      where: { id: productId },
      select: { sku: true },
    });
    throw new AppError('inventory.lots_not_sellable', {
      params: { sku, quantity: text4(stuck) },
      fields: [{ path: `products.${productId}`, code: 'lots_not_sellable' }],
    });
  }
}

/** Lots that an order set aside, by its line. */
async function reservedLots(tx: TenantTx, lines: readonly LeavingLine[]) {
  const ids = lines.flatMap((line) => line.reservedLineId ?? []);
  const found = new Map<string, { lotId: string; quantity: Exact }[]>();
  if (ids.length === 0) return found;
  for (const row of await activeReservations(tx, ids)) {
    if (row.lotId === null) continue;
    const quantity = D(row.quantity).minus(D(row.consumedQuantity));
    found.set(row.salesLineId, [
      ...(found.get(row.salesLineId) ?? []),
      { lotId: row.lotId, quantity },
    ]);
  }
  return found;
}

/** The lot with this number, created when it is new. Null without a number. */
async function openLot(
  tx: TenantTx,
  at: Company & Pick<DossierContext, 'now'>,
  lot: NewLot & { readonly productId: string; readonly supplierId: string | null },
): Promise<{ readonly id: string; readonly expiresOn: string | null } | null> {
  // Typed by hand and scanned from a label, the same number must give the same lot.
  const lotNumber = lot.number.trim().toUpperCase();
  if (lotNumber === '') return null;
  if (lot.expiresOn !== null && lot.manufacturedOn !== null && lot.expiresOn < lot.manufacturedOn) {
    throw invalidField(`products.${lot.productId}.expiryDate`, 'before_production');
  }
  const key = { dossierId: at.dossierId, productId: lot.productId, lotNumber };
  const day = (text: string | null) => (text === null ? null : dateColumn(text));
  await tx.productLot.createMany({
    data: [
      {
        ...key,
        tenantId: at.tenantId,
        supplierId: lot.supplierId,
        productionDate: day(lot.manufacturedOn),
        expiryDate: day(lot.expiresOn),
        createdAt: at.now,
      },
    ],
    skipDuplicates: true,
  });
  const row = await tx.productLot.findFirstOrThrow({ where: key });
  const known = dateOrNull(row.expiryDate);
  if (lot.expiresOn !== null && known !== null && known !== lot.expiresOn) {
    throw new AppError('inventory.lot_date_mismatch', {
      params: { lot: lotNumber, expiryDate: known },
    });
  }
  if (known === null && lot.expiresOn !== null) {
    await tx.productLot.updateMany({
      where: { id: row.id },
      data: { expiryDate: day(lot.expiresOn), productionDate: day(lot.manufacturedOn) },
    });
  }
  return { id: row.id, expiresOn: known ?? lot.expiresOn };
}

/** One lot for a whole line of an entry typed by hand, or none. */
export async function lotOfEntry(
  tx: TenantTx,
  at: DossierContext,
  entry: {
    readonly productId: string;
    readonly quantity: Exact;
    readonly lotId?: string | undefined;
    readonly newLot?:
      | {
          readonly lotNumber: string;
          readonly productionDate?: string | null | undefined;
          readonly expiryDate?: string | null | undefined;
        }
      | undefined;
  },
  path: string,
): Promise<string | null> {
  if (entry.lotId !== undefined) {
    if (entry.newLot !== undefined) throw invalidField(`${path}.newLot`, 'not_used');
    const where = { id: entry.lotId, dossierId: at.dossierId, productId: entry.productId };
    if (!(await tx.productLot.findFirst({ where, select: { id: true } }))) {
      throw invalidField(`${path}.lotId`, 'unknown');
    }
    return entry.lotId;
  }
  const { newLot, productId, quantity } = entry;
  const lots = newLot && [
    {
      number: newLot.lotNumber,
      manufacturedOn: newLot.productionDate ?? null,
      expiresOn: newLot.expiryDate ?? null,
      quantity: text4(quantity),
    },
  ];
  const [found] = await lotStrategy(at.entitlements).arriving(
    tx,
    at,
    [{ productId, quantity, lots }],
    null,
  );
  return found?.[0]?.lotId ?? null;
}
