import type { PermissionDefinition, RoleGrants } from './definition.js';

export const accountingPermissions = {
  'accounting.entry.read': {
    module: 'scf_accounting',
    fr: 'Consulter la comptabilité : journaux, grand livre, balance, états financiers',
    ar: 'الاطلاع على المحاسبة: اليوميات ودفتر الأستاذ وميزان المراجعة والقوائم المالية',
  },
  'accounting.entry.write': {
    module: 'scf_accounting',
    fr: 'Saisir des écritures et lettrer les comptes',
    ar: 'إدخال القيود ومطابقة الحسابات',
  },
  'accounting.entry.post': {
    module: 'scf_accounting',
    fr: 'Valider des écritures, sans retour possible',
    ar: 'المصادقة النهائية على القيود',
    sensitive: true,
  },
  'accounting.period.manage': {
    module: 'scf_accounting',
    fr: "Clôturer et verrouiller les périodes et l'exercice",
    ar: 'إقفال الفترات والسنة المالية وتأمينها',
    sensitive: true,
  },
  'accounting.setup.manage': {
    module: 'scf_accounting',
    fr: 'Modifier le plan comptable et les règles de comptabilisation',
    ar: 'تعديل مخطط الحسابات وقواعد التقييد',
    sensitive: true,
  },
  'accounting.portal.read': {
    module: 'scf_accounting',
    fr: "Ouvrir l'espace du comptable externe",
    ar: 'فتح فضاء المحاسب الخارجي',
    gate: { module: 'scf_accounting', flag: 'enable_accountant_portal' },
  },
} as const satisfies Record<string, PermissionDefinition>;

export const accountingRoles: RoleGrants<typeof accountingPermissions> = {
  MANAGER: ['accounting.entry.read'],
  ACCOUNTANT: [
    'accounting.entry.read',
    'accounting.entry.write',
    'accounting.entry.post',
    'accounting.period.manage',
    'accounting.setup.manage',
    'accounting.portal.read',
  ],
};
