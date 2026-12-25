import type { PlatformTx, TenantTx } from '../../../platform/database/index.js';

const UNITS = [
  ['PCE', 'Pièce', 'قطعة', 'COUNT', false],
  ['KG', 'Kilogramme', 'كيلوغرام', 'WEIGHT', true],
  ['L', 'Litre', 'لتر', 'VOLUME', true],
  ['M', 'Mètre', 'متر', 'LENGTH', true],
] as const;
const TIERS = [
  ['SUPER_GROS', 'Super-gros', 'سوبر جملة'],
  ['GROS', 'Gros', 'جملة'],
  ['DEMI_GROS', 'Demi-gros', 'نصف جملة'],
  ['DETAIL', 'Détail', 'تجزئة'],
] as const;

/** What every new customer starts with. Safe to repeat: existing rows are left alone. */
export async function provisionCatalog(
  tx: TenantTx | PlatformTx,
  { tenantId, now }: { readonly tenantId: string; readonly now: Date },
): Promise<void> {
  await tx.unit.createMany({
    data: UNITS.map(([code, nameFr, nameAr, dimension, allowsDecimals]) => ({
      tenantId,
      createdAt: now,
      code,
      nameFr,
      nameAr,
      dimension,
      allowsDecimals,
    })),
    skipDuplicates: true,
  });
  await tx.priceTier.createMany({
    data: TIERS.map(([code, nameFr, nameAr], index) => ({
      tenantId,
      createdAt: now,
      code,
      nameFr,
      nameAr,
      position: (index + 1) * 10,
    })),
    skipDuplicates: true,
  });
}
