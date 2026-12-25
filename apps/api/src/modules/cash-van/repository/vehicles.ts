import type { Vehicle } from '@zaki/contracts';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../platform/kernel/index.js';
import { D, text4 } from '../../catalog-colisage/index.js';
import { presentDevice } from './devices.js';
import { UNFINISHED } from './tours.js';

const parts = {
  warehouse: { select: { id: true, code: true, name: true } },
  cashbox: { select: { id: true, code: true, name: true } },
  defaultDriver: { select: { id: true, fullName: true } },
  node: true,
  vanTours: {
    where: { status: { in: [...UNFINISHED] } },
    select: { id: true, number: true, status: true },
    orderBy: { id: 'desc' },
    take: 1,
  },
} satisfies Prisma.VehicleInclude;
export type VehicleRow = Prisma.VehicleGetPayload<{ include: typeof parts }>;
type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;

export const listVehicleRows = (tx: TenantTx, dossierId: string): Promise<VehicleRow[]> =>
  tx.vehicle.findMany({
    where: { dossierId },
    include: parts,
    orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { plate: 'asc' }],
  });

/** Locks the van, so that it is given to one tour and one phone at a time. */
export async function lockVehicle(
  tx: TenantTx,
  { tenantId, dossierId }: Company,
  id: string,
): Promise<VehicleRow> {
  await tx.$queryRaw`SELECT 1 FROM vehicles
    WHERE tenant_id = ${tenantId}::uuid AND dossier_id = ${dossierId}::uuid
      AND id = ${id}::uuid FOR UPDATE`;
  return findVehicle(tx, dossierId, id);
}
export async function findVehicle(
  tx: TenantTx,
  dossierId: string,
  id: string,
): Promise<VehicleRow> {
  const row = await tx.vehicle.findFirst({ where: { id, dossierId }, include: parts });
  if (!row) throw new AppError('resource.not_found');
  return row;
}

export function presentVehicle(row: VehicleRow): Vehicle {
  const { cashbox } = row;
  if (!cashbox) throw new Error(`Vehicle ${row.id} has no cashbox`);
  const [tour] = row.vanTours;
  return {
    id: row.id,
    plate: row.plate,
    label: row.label,
    capacityKg: row.capacityKg && text4(D(row.capacityKg)),
    warehouse: row.warehouse,
    cashbox,
    defaultDriver: row.defaultDriver,
    // A withdrawn phone belongs to the past of the van.
    device: row.node && row.node.status !== 'RETIRED' ? presentDevice(row.node) : null,
    currentTour: tour ? { id: tour.id, number: tour.number ?? '', status: tour.status } : null,
    isArchived: row.archivedAt !== null,
    version: row.version,
  };
}

/** What the drawer holds according to the office. */
export async function cashOf(tx: TenantTx, accountId: string) {
  const sums = await tx.treasuryTransaction.groupBy({
    by: ['direction'],
    where: { accountId },
    _sum: { amount: true },
  });
  return sums.reduce((total, row) => {
    const amount = D(row._sum.amount ?? '0');
    return row.direction === 'IN' ? total.plus(amount) : total.minus(amount);
  }, D('0'));
}
