import type { EntitlementSnapshot } from '@zaki/contracts';
import type { PlatformTx, TenantTx } from '../../../platform/database/index.js';

/** Code, names and SCF account. Every one of them can be renamed or archived later. */
const CATEGORIES = [
  ['CARBURANT', 'Carburant', 'الوقود', '607'],
  ['LOYER', 'Loyer', 'الإيجار', '613'],
  ['ENERGIE', 'Électricité, gaz et eau', 'الكهرباء والغاز والماء', '607'],
  ['ENTRETIEN', 'Entretien et réparations', 'الصيانة والتصليح', '615'],
  ['TELECOM', 'Téléphone et Internet', 'الهاتف والإنترنت', '626'],
  ['BUREAU', 'Fournitures de bureau', 'لوازم المكتب', '607'],
  ['TRANSPORT', 'Transport de marchandises', 'نقل البضائع', '624'],
  ['MISSION', 'Déplacements et missions', 'التنقلات والمهمات', '625'],
  ['ASSURANCE', 'Assurances', 'التأمينات', '616'],
  ['BANQUE', 'Frais bancaires', 'المصاريف البنكية', '627'],
  ['COMMISSION', 'Commissions sur ventes', 'عمولات على المبيعات', '622'],
  ['DIVERS', 'Divers', 'مصاريف متنوعة', '658'],
] as const;

/**
 * One cashbox and the usual expense categories, so that a new company can take cash on its first
 * day. Safe to repeat: a company that already has either keeps its own.
 */
export async function provisionTreasury(
  tx: TenantTx | PlatformTx,
  input: {
    readonly tenantId: string;
    readonly dossierId: string;
    readonly snapshot: EntitlementSnapshot;
    readonly now: Date;
  },
): Promise<void> {
  const { tenantId, dossierId, now } = input;
  if ((await tx.treasuryAccount.count({ where: { tenantId, dossierId } })) === 0) {
    await tx.treasuryAccount.createMany({
      data: [
        {
          tenantId,
          dossierId,
          code: 'CAISSE1',
          name: 'Caisse 1',
          nameAr: 'الصندوق 1',
          kind: 'CASHBOX',
          currencyCode: 'DZD',
          createdAt: now,
        },
      ],
      skipDuplicates: true,
    });
  }
  // The categories are shared by all the companies of a customer.
  if ((await tx.expenseCategory.count({ where: { tenantId } })) > 0) return;
  // Payroll already counts the wages as an expense: paying them then only clears the debt.
  const wages = input.snapshot.modules.payroll_hr ? '421' : '631';
  await tx.expenseCategory.createMany({
    data: [...CATEGORIES, ['SALAIRE', 'Salaires', 'الأجور', wages] as const].map(
      ([code, nameFr, nameAr, glAccountCode]) => ({
        tenantId,
        code,
        nameFr,
        nameAr,
        glAccountCode,
        createdAt: now,
      }),
    ),
    skipDuplicates: true,
  });
}
