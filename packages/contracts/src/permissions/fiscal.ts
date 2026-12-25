import type { PermissionDefinition, RoleGrants } from './definition.js';

export const fiscalPermissions = {
  'fiscal.declaration.read': {
    module: 'wholesale_core',
    fr: 'Voir les déclarations G50 et État 104',
    ar: 'عرض تصريحات G50 والجدول 104',
  },
  'fiscal.declaration.manage': {
    module: 'wholesale_core',
    fr: 'Préparer les déclarations fiscales',
    ar: 'إعداد التصريحات الجبائية',
  },
  'fiscal.declaration.file': {
    module: 'wholesale_core',
    fr: 'Enregistrer le dépôt d’une déclaration',
    ar: 'تسجيل إيداع تصريح',
    sensitive: true,
  },
  'audit.chain.read': {
    module: 'wholesale_core',
    fr: 'Voir l’état de la chaîne de sécurité',
    ar: 'عرض حالة سلسلة الأمان',
  },
  'audit.chain.verify': {
    module: 'wholesale_core',
    fr: 'Vérifier l’intégrité des documents',
    ar: 'التحقق من سلامة الوثائق',
  },
  'audit.pack.export': {
    module: 'wholesale_core',
    fr: 'Exporter le dossier de contrôle fiscal',
    ar: 'تصدير ملف الرقابة الجبائية',
    sensitive: true,
  },
} as const satisfies Record<string, PermissionDefinition>;

export const fiscalRoles: RoleGrants<typeof fiscalPermissions> = {
  MANAGER: [
    'fiscal.declaration.read',
    'fiscal.declaration.manage',
    'fiscal.declaration.file',
    'audit.chain.read',
    'audit.chain.verify',
    'audit.pack.export',
  ],
  ACCOUNTANT: [
    'fiscal.declaration.read',
    'fiscal.declaration.manage',
    'fiscal.declaration.file',
    'audit.chain.read',
    'audit.chain.verify',
    'audit.pack.export',
  ],
};
