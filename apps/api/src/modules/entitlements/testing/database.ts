import { randomUUID } from 'node:crypto';
import type { PresetCode } from '@zaki/contracts';
import type { Database } from '../../../platform/database/index.js';
import type { TenantStatus } from '../domain/resolve.js';

/** A tenant on a preset. Each test makes its own. */
export async function createTenant(
  db: Database,
  preset: PresetCode | null,
  status: TenantStatus = 'ACTIVE',
): Promise<string> {
  return db.withPlatform(async (tx) => {
    const code = preset && (await tx.preset.findUniqueOrThrow({ where: { code: preset } }));
    const { id } = await tx.tenant.create({
      data: {
        slug: `t-${randomUUID()}`,
        displayName: 'Test',
        status,
        presetId: code ? code.id : null,
      },
    });
    return id;
  });
}

export async function createOperator(db: Database): Promise<string> {
  return db.withPlatform(async (tx) => {
    const { id } = await tx.platformUser.create({
      data: {
        email: `${randomUUID()}@example.test`,
        fullName: 'Operator',
        passwordHash: 'unused',
        role: 'OWNER',
      },
    });
    return id;
  });
}

export async function createLocalServer(
  db: Database,
  tenantId: string,
  publicKey: string,
  kind: 'LOCAL_SERVER' | 'VAN_DEVICE' = 'LOCAL_SERVER',
): Promise<string> {
  return db.withPlatform(async (tx) => {
    await db.setTenant(tx, tenantId);
    const { id } = await tx.syncNode.create({
      data: { tenantId, code: 'L01', name: 'Depot', kind, status: 'ACTIVE', publicKey },
    });
    return id;
  });
}
