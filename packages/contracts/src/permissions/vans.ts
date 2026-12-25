import type { PermissionDefinition, RoleGrants } from './definition.js';

export const vansPermissions = {
  'van.vehicle.read': {
    module: 'cash_van_dsd',
    fr: 'Voir les camions et leurs téléphones',
    ar: 'عرض الشاحنات وهواتفها',
  },
  'van.vehicle.manage': {
    module: 'cash_van_dsd',
    fr: 'Ajouter et modifier les camions',
    ar: 'إضافة الشاحنات وتعديلها',
  },
  'van.device.manage': {
    module: 'cash_van_dsd',
    fr: 'Donner, relancer et retirer le téléphone d’un camion',
    ar: 'تسليم هاتف الشاحنة وإعادة تشغيله وسحبه',
    sensitive: true,
  },
  'van.route.manage': {
    module: 'cash_van_dsd',
    fr: 'Gérer les circuits et leurs clients',
    ar: 'إدارة المسارات وزبائنها',
  },
  'van.tour.read': {
    module: 'cash_van_dsd',
    fr: 'Voir les tournées',
    ar: 'عرض الجولات',
  },
  'van.tour.manage': {
    module: 'cash_van_dsd',
    fr: 'Préparer et annuler une tournée',
    ar: 'تحضير جولة وإلغاؤها',
  },
  'van.tour.load': {
    module: 'cash_van_dsd',
    fr: 'Charger un camion et remettre le fonds de caisse',
    ar: 'تحميل شاحنة وتسليم رصيد الصندوق',
  },
  'van.tour.reconcile': {
    module: 'cash_van_dsd',
    fr: 'Contrôler le retour d’une tournée',
    ar: 'مراقبة عودة الجولة',
    sensitive: true,
  },
  'van.anomaly.read': {
    module: 'cash_van_dsd',
    fr: 'Voir les anomalies des tournées',
    ar: 'عرض اختلالات الجولات',
  },
  'van.anomaly.resolve': {
    module: 'cash_van_dsd',
    fr: 'Traiter les anomalies des tournées',
    ar: 'معالجة اختلالات الجولات',
    sensitive: true,
  },
} as const satisfies Record<string, PermissionDefinition>;

export const vansRoles: RoleGrants<typeof vansPermissions> = {
  MANAGER: [
    'van.vehicle.read',
    'van.vehicle.manage',
    'van.device.manage',
    'van.route.manage',
    'van.tour.read',
    'van.tour.manage',
    'van.tour.load',
    'van.tour.reconcile',
    'van.anomaly.read',
    'van.anomaly.resolve',
  ],
};
