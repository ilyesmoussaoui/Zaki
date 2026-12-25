import type { PermissionDefinition, RoleGrants } from './definition.js';

export const importsPermissions = {
  'imports.file.read': {
    module: 'import_d10',
    fr: 'Voir les dossiers d’importation et les prix de revient',
    ar: 'عرض ملفات الاستيراد وأسعار التكلفة',
  },
  'imports.file.manage': {
    module: 'import_d10',
    fr: 'Préparer les dossiers d’importation',
    ar: 'تحضير ملفات الاستيراد',
  },
  'imports.file.validate': {
    module: 'import_d10',
    fr: 'Comptabiliser les frais, réceptionner et arrêter le prix de revient',
    ar: 'تسجيل المصاريف والاستلام وتثبيت سعر التكلفة',
    sensitive: true,
  },
} as const satisfies Record<string, PermissionDefinition>;

export const importsRoles: RoleGrants<typeof importsPermissions> = {
  MANAGER: ['imports.file.read', 'imports.file.manage', 'imports.file.validate'],
  ACCOUNTANT: ['imports.file.read'],
};
