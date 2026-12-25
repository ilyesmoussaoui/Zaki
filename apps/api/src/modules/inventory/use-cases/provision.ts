import type { EntitlementSnapshot } from '@zaki/contracts';
import type { PlatformTx, TenantTx } from '../../../platform/database/index.js';
import { fiscalDateOf } from '../../../platform/kernel/index.js';
import { recordQuota } from '../../entitlements/index.js';

/** The first warehouse of a new company. It takes a slot of `max_warehouses`. Safe to repeat. */
export async function provisionInventory(
  tx: TenantTx | PlatformTx,
  input: {
    readonly tenantId: string;
    readonly dossierId: string;
    readonly snapshot: EntitlementSnapshot;
    readonly now: Date;
  },
): Promise<void> {
  const { count } = await tx.warehouse.createMany({
    data: [
      {
        tenantId: input.tenantId,
        dossierId: input.dossierId,
        code: 'DEPOT',
        name: 'Dépôt principal',
        nameAr: 'المستودع الرئيسي',
        isDefault: true,
        createdAt: input.now,
      },
    ],
    skipDuplicates: true,
  });
  // Recorded, not checked: a company without any warehouse could not work at all.
  if (count > 0) {
    await recordQuota(tx, {
      snapshot: input.snapshot,
      key: 'max_warehouses',
      amount: count,
      fiscalDate: fiscalDateOf(input.now),
    });
  }
}
