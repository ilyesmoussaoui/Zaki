import type { Vehicle, vehicles } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { alreadyExists, given, invalidField, onConstraint } from '../../catalog-colisage/index.js';
import { consumeQuota, releaseQuota } from '../../entitlements/index.js';
import { nextVanCode } from '../domain/invitation.js';
import type { CashVanDeps } from '../ports.js';
import {
  cashOf,
  findVehicle,
  listVehicleRows,
  lockVehicle,
  presentVehicle,
  type VehicleRow,
} from '../repository/vehicles.js';

type Create = z.output<typeof vehicles.create.body>;
type Update = z.output<typeof vehicles.update.body>;

const slot = (ctx: TenantContext) => ({
  snapshot: ctx.entitlements,
  key: 'max_cash_vans' as const,
  fiscalDate: ctx.fiscalDate,
});

export async function listVehicles(
  tx: TenantTx,
  ctx: TenantContext,
): Promise<{ items: Vehicle[] }> {
  const rows = await listVehicleRows(tx, inDossier(ctx).dossierId);
  return { items: rows.map(presentVehicle) };
}

async function checkDriver(tx: TenantTx, dossierId: string, id: string): Promise<void> {
  const driver = await tx.salesRep.findFirst({
    where: { id, dossierId, isDriver: true, archivedAt: null },
  });
  if (!driver) throw invalidField('defaultDriverId', 'unknown');
}

const audited = (row: VehicleRow) => {
  const { plate, label, capacityKg, defaultDriver } = presentVehicle(row);
  return { plate, label, capacityKg, defaultDriverId: defaultDriver?.id ?? null };
};

/** A van is a warehouse and a cashbox on wheels: the three are created together. */
export async function createVehicle(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  body: Create,
): Promise<Vehicle> {
  const company = inDossier(ctx);
  const { tenantId, dossierId } = company;
  await consumeQuota(tx, slot(ctx));
  // Two vans created together would take the same code.
  await deps.audit.begin(tx, company);
  if (body.defaultDriverId) await checkDriver(tx, dossierId, body.defaultDriverId);
  const code = nextVanCode([
    ...(await tx.warehouse.findMany({ select: { code: true } })).map((row) => row.code),
    ...(await tx.syncNode.findMany({ select: { code: true } })).map((row) => row.code),
    ...(await tx.treasuryAccount.findMany({ select: { code: true } })).map((row) => row.code),
  ]);
  const own = { tenantId, dossierId, createdAt: ctx.now };
  const name = body.label ? `${body.label} (${body.plate})` : body.plate;
  const warehouse = await tx.warehouse.create({
    data: { ...own, code, name: name.slice(0, 160), kind: 'VAN' },
  });
  const cashbox = await tx.treasuryAccount.create({
    data: {
      ...own,
      code,
      name: `Caisse ${name}`.slice(0, 160),
      nameAr: `صندوق ${body.plate}`,
      kind: 'VAN_CASHBOX',
      currencyCode: 'DZD',
    },
  });
  const { id } = await onConstraint(
    tx.vehicle.create({
      data: {
        ...own,
        plate: body.plate,
        label: body.label ?? null,
        capacityKg: body.capacityKg ?? null,
        defaultDriverId: body.defaultDriverId ?? null,
        warehouseId: warehouse.id,
        cashboxId: cashbox.id,
      },
    }),
    { duplicate: alreadyExists('plate') },
  );
  const row = await findVehicle(tx, dossierId, id);
  await recordAudit(tx, ctx, {
    action: 'van.vehicle.created',
    entityType: 'vehicle',
    entityId: id,
    after: { ...audited(row), code },
  });
  return presentVehicle(row);
}

async function change(
  tx: TenantTx,
  before: VehicleRow,
  version: number,
  data: Parameters<TenantTx['vehicle']['updateMany']>[0]['data'],
): Promise<VehicleRow> {
  const { count } = await onConstraint(
    tx.vehicle.updateMany({
      where: { id: before.id, version },
      data: { ...data, version: { increment: 1 } },
    }),
    { duplicate: alreadyExists('plate') },
  );
  if (count !== 1) throw new AppError('resource.version_conflict');
  return findVehicle(tx, before.dossierId, before.id);
}

export async function updateVehicle(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  { version, ...body }: Update,
): Promise<Vehicle> {
  const { dossierId } = inDossier(ctx);
  const before = await findVehicle(tx, dossierId, id);
  if (before.archivedAt) throw new AppError('resource.invalid_state');
  if (body.defaultDriverId) await checkDriver(tx, dossierId, body.defaultDriverId);
  const after = await change(tx, before, version, given(body));
  await recordAudit(tx, ctx, {
    action: 'van.vehicle.updated',
    entityType: 'vehicle',
    entityId: id,
    before: audited(before),
    after: audited(after),
  });
  return presentVehicle(after);
}

export async function archiveVehicle(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  version: number,
): Promise<Vehicle> {
  const company = inDossier(ctx);
  await releaseQuota(tx, slot(ctx));
  const before = await lockVehicle(tx, company, id);
  // Nothing can be loaded or handed in while the van is being checked.
  await deps.audit.begin(tx, company);
  if (before.archivedAt) throw new AppError('resource.invalid_state');
  const reason = await stillUsed(tx, before);
  if (reason) throw new AppError('resource.in_use', { params: { reason } });
  const after = await change(tx, before, version, { archivedAt: ctx.now, nodeId: null });
  const archive = { archivedAt: ctx.now, version: { increment: 1 } } as const;
  await tx.warehouse.updateMany({ where: { id: before.warehouseId }, data: archive });
  if (before.cashboxId) {
    await tx.treasuryAccount.updateMany({ where: { id: before.cashboxId }, data: archive });
  }
  await recordAudit(tx, ctx, {
    action: 'van.vehicle.archived',
    entityType: 'vehicle',
    entityId: id,
  });
  return presentVehicle(after);
}

async function stillUsed(tx: TenantTx, row: VehicleRow): Promise<string | null> {
  const tour = await tx.vanTour.findFirst({
    where: { vehicleId: row.id, status: { notIn: ['RECONCILED', 'CANCELLED'] } },
  });
  if (tour) return 'tour';
  if (row.node && row.node.status !== 'RETIRED') return 'device';
  const goods = await tx.stockLevel.findFirst({
    where: { warehouseId: row.warehouseId, quantityOnHand: { not: 0 } },
  });
  if (goods) return 'stock';
  return row.cashboxId && !(await cashOf(tx, row.cashboxId)).isZero() ? 'cash' : null;
}

export async function listDrivers(tx: TenantTx, ctx: TenantContext) {
  const rows = await tx.salesRep.findMany({
    where: { dossierId: inDossier(ctx).dossierId, isDriver: true, archivedAt: null },
    orderBy: { fullName: 'asc' },
  });
  return {
    items: rows.map((row) => ({
      id: row.id,
      code: row.code,
      fullName: row.fullName,
      idCardNumber: row.idCardNumber,
      hasUser: row.userId !== null,
    })),
  };
}
