import { isOpen, type Gate } from '@zaki/contracts';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import { dateOrNull, dateText } from '../../catalog-colisage/index.js';
import { accessOf } from './access.js';
import { seenFrom } from './transfers.js';

const SLIPS = {
  INTER_WAREHOUSE: 'TRANSFER',
  VAN_LOADING: 'LOADING',
  VAN_RETURN: 'UNLOADING',
} as const;
/** Two modules' papers share one address, so the module is checked here and not on the route. */
const GATES = {
  INTER_WAREHOUSE: { module: 'multi_warehouse' },
  VAN_LOADING: { module: 'cash_van_dsd' },
  VAN_RETURN: { module: 'cash_van_dsd' },
} as const satisfies Record<keyof typeof SLIPS, Gate>;

/** A transfer, van loading or van return as the print engine wants it, without the company. */
export async function stockTransferPrint(tx: TenantTx, ctx: DossierContext, id: string) {
  const row = await tx.stockTransfer.findFirst({
    where: { AND: [seenFrom(await accessOf(tx, ctx)), { id, dossierId: ctx.dossierId }] },
    include: {
      fromWarehouse: true,
      toWarehouse: true,
      tour: { include: { driver: true, vehicle: true, route: true } },
      stockTransferLines: {
        include: { product: { include: { baseUnit: true } }, packaging: true, lot: true },
        orderBy: { lineNo: 'asc' },
      },
      // The movement out of the first warehouse is the legal record of the slip.
      stockOperations: {
        where: { type: { in: ['TRANSFER_OUT', 'VAN_LOADING', 'VAN_UNLOADING'] } },
        select: { sequenceNo: true, recordHash: true },
      },
    },
  });
  if (!row || !isOpen(GATES[row.kind], ctx.entitlements)) return null;
  const { tour } = row;
  const [record] = row.stockOperations;
  const place = (at: typeof row.fromWarehouse) => ({
    name: at.name,
    nameAr: at.nameAr,
    address: at.address,
  });
  return {
    type: 'STOCK_SLIP' as const,
    slipType: SLIPS[row.kind],
    number: row.number,
    issueDate: dateText(row.transferDate),
    from: place(row.fromWarehouse),
    to: place(row.toWarehouse),
    transport: {
      driverName: tour?.driver.fullName ?? null,
      driverIdNumber: tour?.driver.idCardNumber ?? null,
      vehiclePlate: tour?.vehicle.plate ?? null,
      authorizationNo: null,
      authorizationDate: null,
    },
    route: tour?.route?.name ?? null,
    tourNumber: tour?.number ?? null,
    openingCash: row.kind === 'VAN_LOADING' ? (tour?.openingCash.toFixed(4) ?? null) : null,
    lines: row.stockTransferLines.map((line) => ({
      reference: line.product.sku,
      description: line.product.nameFr,
      descriptionAr: line.product.nameAr,
      packagingLabel: line.packaging.nameFr,
      packagingQuantity: line.packagingQuantity.toFixed(4),
      baseQuantity: line.quantity.toFixed(4),
      baseUnit: line.product.baseUnit.code,
      lots: line.lot
        ? [{ code: line.lot.lotNumber, expiryDate: dateOrNull(line.lot.expiryDate) }]
        : [],
    })),
    notes: row.notes,
    proof:
      record?.sequenceNo != null && record.recordHash !== null
        ? { sequenceNo: record.sequenceNo.toString(), recordHash: record.recordHash }
        : null,
  };
}
