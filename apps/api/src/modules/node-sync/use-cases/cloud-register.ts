import type { nodes } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { codeHash, newActivationCode } from '../domain/activation-code.js';
import type { CloudDeps } from '../ports.js';

type ServerView = z.input<typeof nodes.customerServer>;
type Terms = z.output<typeof nodes.servers.renewCode.body>;

const DAY_MS = 86_400_000;
const CODE_DAYS = 7;

async function openTenant(deps: CloudDeps, tx: PlatformTx, tenantId: string) {
  const [row] = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
  if (!row) throw new AppError('resource.not_found');
  await deps.db.setTenant(tx, tenantId);
  return row;
}

async function view(tx: PlatformTx, tenantId: string, id?: string): Promise<ServerView[]> {
  const servers = await tx.syncNode.findMany({
    where: { tenantId, kind: 'LOCAL_SERVER', ...(id ? { id } : {}) },
    include: { nodeEnrollments: { orderBy: { id: 'desc' }, take: 1 }, replicationTenants: true },
    orderBy: { id: 'desc' },
  });
  // Newest first, so the first one of each server's key is the one in force.
  const licenses = await tx.license.findMany({
    where: { tenantId, licenseRevocation: null },
    orderBy: { id: 'desc' },
    take: 1,
  });
  return servers.map((server) => {
    const enrolment = server.nodeEnrollments[0];
    const copy = server.replicationTenants[0];
    return {
      id: server.id,
      code: server.code,
      name: server.name,
      status: server.status,
      replacesId: enrolment?.replacesNodeId ?? null,
      codeExpiresAt:
        server.status === 'PENDING' && enrolment ? enrolment.expiresAt.toISOString() : null,
      activatedAt: enrolment?.usedAt?.toISOString() ?? null,
      lastContactAt: copy?.lastContactAt?.toISOString() ?? null,
      receivedBatches: (copy?.lastSeq ?? 0n).toString(),
      licenseExpiresAt: copy ? (licenses[0]?.expiresAt.toISOString() ?? null) : null,
      report: (copy?.report ?? null) as ServerView['report'],
    };
  });
}

/** Cancels earlier codes of this server and makes a new one. */
async function giveCode(
  tx: PlatformTx,
  ctx: PlatformContext,
  server: { readonly tenantId: string; readonly nodeId: string },
  terms: Terms,
) {
  const code = newActivationCode();
  const expiresAt = new Date(ctx.now.getTime() + CODE_DAYS * DAY_MS);
  await tx.nodeEnrollment.updateMany({
    where: { ...server, usedAt: null, cancelledAt: null },
    data: { cancelledAt: ctx.now },
  });
  await tx.nodeEnrollment.create({
    data: {
      ...server,
      codeHash: codeHash(code),
      expiresAt,
      licenseDays: terms.validDays,
      graceDays: terms.graceDays,
      createdById: ctx.identity.platformUserId,
      createdAt: ctx.now,
    },
  });
  const [server_] = await view(tx, server.tenantId, server.nodeId);
  if (!server_) throw new Error('The server just registered cannot be read back');
  return { ...server_, activation: { code, expiresAt: expiresAt.toISOString() } };
}

export const listServers = (deps: CloudDeps, tenantId: string) =>
  deps.db.withPlatform(async (tx) => {
    await deps.db.setTenant(tx, tenantId);
    return { items: await view(tx, tenantId) };
  });

export const registerServer = (
  deps: CloudDeps,
  ctx: PlatformContext,
  tenantId: string,
  body: z.output<typeof nodes.servers.register.body>,
) =>
  deps.db.withPlatform(async (tx) => {
    const { status } = await openTenant(deps, tx, tenantId);
    if (status === 'PROSPECT' || status === 'ARCHIVED') {
      throw new AppError('resource.invalid_state', { params: { state: status } });
    }
    const servers = await tx.syncNode.findMany({ where: { tenantId, kind: 'LOCAL_SERVER' } });
    // Two codes at once would let two machines believe that they are the customer's server.
    if (servers.some((server) => server.status === 'PENDING')) {
      throw new AppError('resource.already_exists', { params: { field: 'server' } });
    }
    const node = await tx.syncNode.create({
      data: {
        tenantId,
        code: `S${servers.length + 1}`,
        name: body.name,
        kind: 'LOCAL_SERVER',
        status: 'PENDING',
        // The server makes its own key when it is activated.
        publicKey: '',
        createdAt: ctx.now,
      },
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'node-sync.server.registered',
      entityType: 'sync_node',
      entityId: node.id,
      after: { code: node.code, name: node.name, licenseDays: body.validDays },
    });
    return giveCode(tx, ctx, { tenantId, nodeId: node.id }, body);
  });

export const renewCode = (
  deps: CloudDeps,
  ctx: PlatformContext,
  { id: tenantId, serverId: nodeId }: { id: string; serverId: string },
  body: Terms,
) =>
  deps.db.withPlatform(async (tx) => {
    await openTenant(deps, tx, tenantId);
    const node = await tx.syncNode.findUnique({
      where: { tenantId_id: { tenantId, id: nodeId }, kind: 'LOCAL_SERVER' },
    });
    if (!node) throw new AppError('resource.not_found');
    if (node.status !== 'PENDING') {
      throw new AppError('resource.invalid_state', { params: { state: node.status } });
    }
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'node-sync.server.code_renewed',
      entityType: 'sync_node',
      entityId: nodeId,
      after: { licenseDays: body.validDays },
    });
    return giveCode(tx, ctx, { tenantId, nodeId }, body);
  });
