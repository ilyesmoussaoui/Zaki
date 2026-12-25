import type { PlatformTx, TenantTx } from '../../../platform/database/index.js';

/** The first cashbox of a new company: without one, a cash sale has nowhere to go. */
export async function provisionTreasury(
  tx: TenantTx | PlatformTx,
  input: { readonly tenantId: string; readonly dossierId: string; readonly now: Date },
): Promise<void> {
  await tx.treasuryAccount.createMany({
    data: [
      {
        tenantId: input.tenantId,
        dossierId: input.dossierId,
        code: 'CAISSE',
        name: 'Caisse principale',
        nameAr: 'الصندوق الرئيسي',
        kind: 'CASHBOX',
        currencyCode: 'DZD',
        createdAt: input.now,
      },
    ],
    skipDuplicates: true,
  });
}
