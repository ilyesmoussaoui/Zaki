import type { PermissionDefinition, RoleGrants } from './definition.js';

export const payrollPermissions = {
  'payroll.employee.read': {
    module: 'payroll_hr',
    fr: 'Voir les employés',
    ar: 'عرض الموظفين',
  },
  'payroll.employee.manage': {
    module: 'payroll_hr',
    fr: 'Modifier les fiches des employés',
    ar: 'تعديل ملفات الموظفين',
    sensitive: true,
  },
  'payroll.salary.read': {
    module: 'payroll_hr',
    fr: 'Voir les salaires et les bulletins de paie',
    ar: 'عرض الأجور وكشوف الرواتب',
    sensitive: true,
  },
  'payroll.salary.manage': {
    module: 'payroll_hr',
    fr: 'Embaucher, fixer les salaires, les primes et les avances',
    ar: 'التوظيف وتحديد الأجور والمنح والتسبيقات',
    sensitive: true,
  },
  'payroll.attendance.read': {
    module: 'payroll_hr',
    fr: 'Voir la présence et les congés',
    ar: 'عرض الحضور والعطل',
  },
  'payroll.attendance.manage': {
    module: 'payroll_hr',
    fr: 'Importer et corriger la présence, demander un congé',
    ar: 'استيراد الحضور وتصحيحه وطلب العطل',
  },
  'payroll.leave.approve': {
    module: 'payroll_hr',
    fr: 'Accorder ou refuser les congés',
    ar: 'الموافقة على العطل أو رفضها',
  },
  'payroll.rubrique.read': {
    module: 'payroll_hr',
    fr: 'Voir les rubriques de paie',
    ar: 'عرض عناصر الأجر',
  },
  'payroll.rubrique.manage': {
    module: 'payroll_hr',
    fr: 'Modifier les rubriques et les formules de paie',
    ar: 'تعديل عناصر الأجر وصيغ الحساب',
    sensitive: true,
  },
  'payroll.settings.manage': {
    module: 'payroll_hr',
    fr: 'Régler les horaires, les jours fériés et les numéros employeur',
    ar: 'ضبط أوقات العمل والأعياد وأرقام صاحب العمل',
  },
  'payroll.run.manage': {
    module: 'payroll_hr',
    fr: 'Préparer et calculer la paie',
    ar: 'تحضير الأجور وحسابها',
    sensitive: true,
  },
  'payroll.run.validate': {
    module: 'payroll_hr',
    fr: 'Valider la paie du mois',
    ar: 'المصادقة على أجور الشهر',
    sensitive: true,
  },
  'payroll.declaration.read': {
    module: 'payroll_hr',
    fr: 'Voir les déclarations sociales',
    ar: 'عرض التصريحات الاجتماعية',
    sensitive: true,
  },
  'payroll.declaration.export': {
    module: 'payroll_hr',
    fr: 'Produire les fichiers DAS, ATS et les bordereaux',
    ar: 'إصدار ملفات DAS وATS والجداول',
    sensitive: true,
  },
} as const satisfies Record<string, PermissionDefinition>;

export const payrollRoles: RoleGrants<typeof payrollPermissions> = {
  MANAGER: [
    'payroll.employee.read',
    'payroll.employee.manage',
    'payroll.attendance.read',
    'payroll.attendance.manage',
    'payroll.leave.approve',
  ],
  ACCOUNTANT: [
    'payroll.employee.read',
    'payroll.employee.manage',
    'payroll.salary.read',
    'payroll.salary.manage',
    'payroll.attendance.read',
    'payroll.attendance.manage',
    'payroll.rubrique.read',
    'payroll.rubrique.manage',
    'payroll.settings.manage',
    'payroll.run.manage',
    'payroll.declaration.read',
    'payroll.declaration.export',
  ],
};
