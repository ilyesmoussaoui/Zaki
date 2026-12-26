import type { Vehicle, vanSync, vehicles } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type PublicContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { dateText } from '../../catalog-colisage/index.js';
import {
  INVITATION_HOURS,
  invitationHash,
  newInvitationCode,
  nextDeviceCode,
} from '../domain/invitation.js';
import type { CashVanDeps } from '../ports.js';
import { lockNode, presentDevice, type NodeRow } from '../repository/devices.js';
import { lockTour } from '../repository/tours.js';
import {
  findVehicle,
  lockVehicle,
  presentVehicle,
  type VehicleRow,
} from '../repository/vehicles.js';
import { openVanSeries } from './series.js';

type Invitation = z.input<typeof vehicles.invite.response>;
type Enrolment = z.output<typeof vanSync.enrol.body>;

/** Gives a van a new phone: its place in the registry, its hash chain, and a code to type. */
export async function inviteDevice(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  vehicleId: string,
): Promise<Invitation> {
  const company = inDossier(ctx);
  const vehicle = await lockVehicle(tx, company, vehicleId);
  if (vehicle.archivedAt) throw new AppError('resource.invalid_state');
  const { node } = vehicle;
  if (node && (node.status === 'ACTIVE' || node.status === 'QUARANTINED')) {
    throw new AppError('van.device_in_use', { params: { device: node.code } });
  }
  const invited = node?.status === 'PENDING' ? node : await newDevice(deps, tx, ctx, vehicle);
  await tx.vanDeviceInvitation.updateMany({
    where: { nodeId: invited.id, usedAt: null, cancelledAt: null },
    data: { cancelledAt: ctx.now },
  });
  const code = newInvitationCode();
  const expiresAt = new Date(ctx.now.getTime() + INVITATION_HOURS * 3_600_000);
  await tx.vanDeviceInvitation.create({
    data: {
      tenantId: ctx.tenantId,
      nodeId: invited.id,
      codeHash: invitationHash(ctx.tenantId, code),
      expiresAt,
      createdById: ctx.identity.userId,
      createdAt: ctx.now,
    },
  });
  await recordAudit(tx, ctx, {
    action: 'van.device.invited',
    entityType: 'sync_node',
    entityId: invited.id,
    after: { device: invited.code, plate: vehicle.plate },
  });
  return { code, expiresAt: expiresAt.toISOString(), device: presentDevice(invited) };
}

async function newDevice(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  vehicle: VehicleRow,
): Promise<NodeRow> {
  const company = inDossier(ctx);
  const v = await deps.audit.begin(tx, company);
  const used = new Set(
    (await tx.syncNode.findMany({ select: { code: true } })).map((row) => row.code),
  );
  const node = await tx.syncNode.create({
    data: {
      tenantId: ctx.tenantId,
      code: nextDeviceCode(vehicle.warehouse.code, used),
      name: vehicle.plate,
      kind: 'VAN_DEVICE',
      status: 'PENDING',
      // The phone makes its own key. Until then nothing it signs can be accepted.
      publicKey: '',
      createdAt: ctx.now,
    },
  });
  await deps.audit.openDeviceChain(tx, v, node.id);
  await tx.vehicle.updateMany({ where: { id: vehicle.id }, data: { nodeId: node.id } });
  const [waiting] = vehicle.vanTours;
  if (waiting?.status === 'LOADED') {
    // The withdrawn phone can start nothing any more, so its successor takes the loaded van.
    const tour = await lockTour(tx, company, waiting.id);
    await openVanSeries(deps, tx, v, node, dateText(tour.tourDate));
    await tx.vanTour.updateMany({
      where: { id: tour.id },
      data: { nodeId: node.id, version: { increment: 1 } },
    });
    await recordAudit(tx, ctx, {
      action: 'van.tour.device_replaced',
      entityType: 'van_tour',
      entityId: tour.id,
      before: { device: tour.node?.code ?? null },
      after: { device: node.code },
    });
  }
  return node;
}

/** Guessing a code: 30 letters, 10 places, and this many tries an hour from one address. */
const TRIES = { limit: 20, windowSeconds: 3_600 } as const;

/** The phone's first call. It proves nothing but the code, so a wrong one says nothing more. */
export async function enrolDevice(
  deps: CashVanDeps,
  ctx: Pick<PublicContext, 'ip' | 'now'>,
  body: Enrolment,
): Promise<z.input<typeof vanSync.enrol.response>> {
  const tries = await deps.cache.increment(`van:enrol:${ctx.ip}`, TRIES.windowSeconds);
  if (tries > TRIES.limit) throw new AppError('request.rate_limited');
  const invalid = () => new AppError('device.invitation_invalid');
  const tenant = await deps.db.resolveTenant(body.tenant);
  if (!tenant) throw invalid();
  const { tenantId } = tenant;
  const entitlements = await deps.snapshots.current(tenantId, ctx.now);
  if (!entitlements.modules.cash_van_dsd || entitlements.lifecycle !== 'ACTIVE') throw invalid();
  return deps.db.withTenant({ tenantId }, async (tx) => {
    const codeHash = invitationHash(tenantId, body.code);
    const { count } = await tx.vanDeviceInvitation.updateMany({
      where: { codeHash, usedAt: null, cancelledAt: null, expiresAt: { gt: ctx.now } },
      data: { usedAt: ctx.now },
    });
    if (count !== 1) throw invalid();
    const { nodeId } = await tx.vanDeviceInvitation.findFirstOrThrow({ where: { codeHash } });
    const node = await lockNode(tx, tenantId, nodeId);
    if (node.status !== 'PENDING') throw invalid();
    await tx.syncNode.updateMany({
      where: { id: nodeId },
      data: {
        publicKey: body.publicKey,
        status: 'ACTIVE',
        appVersion: body.appVersion,
        lastSeenAt: ctx.now,
      },
    });
    const { dossier } = await tx.vehicle.findFirstOrThrow({
      where: { nodeId },
      select: { dossier: { select: { legalName: true, tradeName: true } } },
    });
    return {
      tenantId,
      nodeId,
      code: node.code,
      companyName: dossier.tradeName ?? dossier.legalName,
      serverTime: ctx.now.toISOString(),
    };
  });
}

async function deviceOf(
  tx: TenantTx,
  ctx: TenantContext,
  vehicleId: string,
): Promise<{ vehicle: VehicleRow; node: NodeRow }> {
  const vehicle = await lockVehicle(tx, inDossier(ctx), vehicleId);
  if (!vehicle.node || vehicle.node.status === 'RETIRED') {
    throw new AppError('van.device_missing');
  }
  return { vehicle, node: await lockNode(tx, ctx.tenantId, vehicle.node.id) };
}

/** Ends a phone for good. Its series close: another phone writes in its own. */
export async function withdrawDevice(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  vehicleId: string,
  { reason, acceptsLoss }: z.output<typeof vehicles.withdrawDevice.body>,
): Promise<Vehicle> {
  const company = inDossier(ctx);
  const { vehicle, node } = await deviceOf(tx, ctx, vehicleId);
  const [tour] = vehicle.vanTours;
  if (tour && !acceptsLoss) {
    throw new AppError('van.device_has_open_tour', { params: { tour: tour.number } });
  }
  const v = await deps.audit.begin(tx, company);
  await tx.syncNode.updateMany({
    where: { id: node.id },
    data: { status: 'RETIRED', retiredAt: ctx.now },
  });
  await tx.vanDeviceInvitation.updateMany({
    where: { nodeId: node.id, usedAt: null, cancelledAt: null },
    data: { cancelledAt: ctx.now },
  });
  await deps.fiscal.closeSeries(tx, v, node.id, reason);
  const chain = await tx.iscaChain.findFirstOrThrow({ where: { nodeId: node.id } });
  // The company's own chain says where the phone's chain ended, so nothing can be added later.
  await deps.audit.recordEvent(tx, v, {
    id: await newId(tx),
    kind: 'NODE_RETIREMENT',
    details: {
      node_id: node.id,
      device: node.code,
      chain_id: chain.id,
      last_sequence_no: chain.headSequenceNo.toString(),
      last_record_hash: chain.headHash,
    },
    reason,
  });
  await recordAudit(tx, ctx, {
    action: 'van.device.withdrawn',
    entityType: 'sync_node',
    entityId: node.id,
    reason,
    before: { device: node.code, status: node.status, tour: tour?.number ?? null },
  });
  return presentVehicle(await findVehicle(tx, company.dossierId, vehicleId));
}

async function newId(tx: TenantTx): Promise<string> {
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT uuidv7()::text AS id`;
  if (!row) throw new Error('uuidv7() returned nothing');
  return row.id;
}

/** The phone sends the envelope that stopped it once more. If it is still wrong it stops again. */
export async function retryDevice(
  tx: TenantTx,
  ctx: TenantContext,
  vehicleId: string,
  reason: string,
): Promise<Vehicle> {
  const { node } = await deviceOf(tx, ctx, vehicleId);
  if (node.status !== 'QUARANTINED') throw new AppError('resource.invalid_state');
  await tx.syncNode.updateMany({
    where: { id: node.id },
    data: { status: 'ACTIVE', quarantineReason: null },
  });
  await recordAudit(tx, ctx, {
    action: 'van.device.retried',
    entityType: 'sync_node',
    entityId: node.id,
    reason,
    before: { quarantineReason: node.quarantineReason },
  });
  return presentVehicle(await findVehicle(tx, inDossier(ctx).dossierId, vehicleId));
}
