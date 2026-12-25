import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import type { PlatformContext } from '../../../platform/kernel/index.js';
import { readOwnLicense } from '../../entitlements/index.js';
import type { Deps } from '../ports.js';
import { lockTenant } from '../repository/tenants.js';
import { unitOfWork } from '../unit-of-work.js';

type LicenseView = z.input<typeof platform.license>;
type IssueBody = z.output<typeof platform.licenses.issue.body>;
const DAY_MS = 86_400_000;

async function readLicenses(tx: PlatformTx, where: { tenantId?: string; id?: string }) {
  const rows = await tx.license.findMany({
    where,
    include: { licenseRevocation: { select: { createdAt: true } } },
    orderBy: { id: 'desc' },
  });
  return rows.map((row): LicenseView & { token: string; tenantId: string } => {
    const { nodeFingerprint, snapshot } = readOwnLicense(row.token);
    return {
      id: row.id,
      serial: row.serial,
      nodeFingerprint,
      snapshotVersion: snapshot.version,
      issuedAt: row.issuedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      graceDays: row.graceDays,
      revokedAt: row.licenseRevocation?.createdAt.toISOString() ?? null,
      lifecycle: snapshot.lifecycle,
      token: row.token,
      tenantId: row.tenantId,
    };
  });
}

export async function listLicenses(deps: Deps, tenantId: string) {
  return deps.db.withPlatform((tx) => readLicenses(tx, { tenantId }));
}

export async function issueLicense(
  deps: Deps,
  ctx: PlatformContext,
  tenantId: string,
  body: IssueBody,
) {
  return unitOfWork(deps, async (tx) => {
    await lockTenant(tx, tenantId);
    await deps.db.setTenant(tx, tenantId);
    const { id } = await deps.entitlements.issueLicense(tx, {
      tenantId,
      nodeId: body.nodeId,
      expiresAt: new Date(ctx.now.getTime() + body.validDays * DAY_MS),
      graceDays: body.graceDays,
      issuedById: ctx.identity.platformUserId,
      now: ctx.now,
    });
    const [license] = await readLicenses(tx, { id });
    if (!license) throw new Error('The licence just issued cannot be read back');
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'super-admin.license.issued',
      entityType: 'license',
      entityId: id,
      after: { serial: license.serial, nodeId: body.nodeId, expiresAt: license.expiresAt },
    });
    return license;
  });
}

export async function revokeLicense(deps: Deps, ctx: PlatformContext, id: string, reason: string) {
  return unitOfWork(deps, async (tx) => {
    const { tenantId, replacement } = await deps.entitlements.revokeLicense(tx, {
      licenseId: id,
      reason,
      revokedById: ctx.identity.platformUserId,
      now: ctx.now,
    });
    await recordPlatformAudit(tx, ctx, {
      tenantId,
      action: 'super-admin.license.revoked',
      entityType: 'license',
      entityId: id,
      reason,
      after: { replacedBy: replacement?.id ?? null },
    });
    const [after] = await readLicenses(tx, { id });
    if (!after) throw new Error('The licence just revoked cannot be read back');
    return after;
  });
}
