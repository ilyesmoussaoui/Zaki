import { nodes } from '@zaki/contracts';
import { recordPlatformAudit } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import { writePackage, type Page } from '../domain/package-file.js';
import type { CloudDeps } from '../ports.js';
import { currentBundle } from './cloud-bundle.js';
import { enrol } from './cloud-enrol.js';
import { allPages } from './cloud-records.js';

const fileName = (kind: string, ctx: PlatformContext) => `zaki-${kind}-${ctx.fiscalDate}.zaki`;

/** For a server without internet: its request file goes in, its activation file comes out. */
export async function activationFile(deps: CloudDeps, ctx: PlatformContext, request: Uint8Array) {
  const parsed = nodes.enrolment.safeParse(json(request));
  if (!parsed.success) {
    throw new AppError('node.file_invalid', { params: { reason: 'not_a_request' } });
  }
  const { bundle, token } = await enrol(deps, parsed.data, ctx.now);
  await deps.db.withPlatform((tx) =>
    recordPlatformAudit(tx, ctx, {
      tenantId: bundle.tenantId,
      action: 'node-sync.activation_file.created',
      entityType: 'sync_node',
      entityId: bundle.nodeId,
    }),
  );
  const bytes = await writePackage(deps.signer, token, allPages(deps, bundle.tenantId));
  if (bytes.length > nodes.ACTIVATION_FILE_MAX_BYTES) {
    throw new AppError('node.file_invalid', { params: { reason: 'too_large' } });
  }
  return { name: fileName('activation', ctx), mimeType: nodes.SERVER_FILE_TYPE, bytes };
}

export async function updateFile(
  deps: CloudDeps,
  ctx: PlatformContext,
  { id: tenantId, serverId: nodeId }: { id: string; serverId: string },
) {
  const bundle = await deps.db.withPlatform(async (tx) => {
    await deps.db.setTenant(tx, tenantId);
    const server = await tx.syncNode.findUnique({
      where: { tenantId_id: { tenantId, id: nodeId }, kind: 'LOCAL_SERVER' },
    });
    if (!server) throw new AppError('resource.not_found');
    if (server.status !== 'ACTIVE') {
      throw new AppError('resource.invalid_state', { params: { state: server.status } });
    }
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'node-sync.update_file.created',
      entityType: 'sync_node',
      entityId: nodeId,
    });
    return currentBundle(deps, tx, { tenantId, nodeId, now: ctx.now });
  });
  const none = async function* (): AsyncGenerator<Page> {};
  const bytes = await writePackage(deps.signer, await deps.signer.bundle(bundle), none());
  return { name: fileName('update', ctx), mimeType: nodes.SERVER_FILE_TYPE, bytes };
}

function json(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return null;
  }
}
