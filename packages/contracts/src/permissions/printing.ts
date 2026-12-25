import type { PermissionDefinition, RoleGrants } from './definition.js';

export const printingPermissions = {
  'custom_fields.field.manage': {
    module: 'wholesale_core',
    gate: { module: 'wholesale_core', flag: 'enable_custom_fields' },
    fr: 'Gérer les champs personnalisés',
    ar: 'إدارة الحقول المخصصة',
  },
  'printing.template.manage': {
    module: 'wholesale_core',
    gate: { module: 'wholesale_core', flag: 'enable_custom_print_templates' },
    fr: 'Modifier les modèles d’impression',
    ar: 'تعديل نماذج الطباعة',
  },
} as const satisfies Record<string, PermissionDefinition>;

export const printingRoles: RoleGrants<typeof printingPermissions> = {
  MANAGER: ['custom_fields.field.manage', 'printing.template.manage'],
};
