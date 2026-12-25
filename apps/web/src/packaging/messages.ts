import { defineAreaMessages } from '../messages.js';

const fr = {
  'packaging.title': 'Emballages consignés',
  'packaging.none': 'Aucun emballage sur ce document.',
  'packaging.computed': 'Calculés d’après les cartons ou le bon livré.',
  'packaging.typed': 'Comptés à la main.',
  'packaging.text': 'Ce qui accompagne vraiment la marchandise. Vide : aucun.',
  'packaging.kind': 'Emballage',
  'packaging.count': 'Nombre',
  'packaging.unit': 'Consigne pour un',
  'packaging.countOf': 'Nombre, {kind}',
  'packaging.unitOf': 'Consigne, {kind}',
  'packaging.compute': 'Recalculer d’après les cartons',
  'packaging.atMost': '{count} au plus.',
  'packaging.edit': 'Modifier',
  'packaging.whole': 'Un nombre entier.',
} as const;

export const { catalogs, useT } = defineAreaMessages(fr, {
  'packaging.title': 'أغلفة مسترجعة',
  'packaging.none': 'لا أغلفة في هذه الوثيقة.',
  'packaging.computed': 'محسوبة حسب الكراتين أو سند التسليم.',
  'packaging.typed': 'معدودة يدويا.',
  'packaging.text': 'ما يرافق البضاعة فعلا. فارغ: لا شيء.',
  'packaging.kind': 'الغلاف',
  'packaging.count': 'العدد',
  'packaging.unit': 'ضمان الواحد',
  'packaging.countOf': 'العدد، {kind}',
  'packaging.unitOf': 'الضمان، {kind}',
  'packaging.compute': 'إعادة الحساب حسب الكراتين',
  'packaging.atMost': '{count} على الأكثر.',
  'packaging.edit': 'تعديل',
  'packaging.whole': 'عدد صحيح.',
});
