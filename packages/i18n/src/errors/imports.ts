import type { Catalogs } from '../translate.js';

const fr = {
  'errors.imports.file_locked': 'L’état du dossier d’importation ne permet plus cette opération.',
  'errors.imports.has_posted_charges':
    'Des frais de ce dossier sont déjà comptabilisés. Annulez-les d’abord.',
  'errors.imports.nothing_to_receive':
    'Ajoutez au moins une facture étrangère avec ses articles avant la réception.',
  'errors.imports.measure_missing':
    'Un frais est réparti au poids ou au volume, mais il manque cette mesure aux lignes : {lines}.',
  'errors.imports.reference_missing':
    'Indiquez le créancier, le numéro et la date de la pièce avant de la comptabiliser.',
  'errors.imports.tva_mismatch':
    'La TVA {tvaCode} saisie s’écarte de plus de 1 DA du calcul ({expected} DA).',
  'errors.imports.estimates_left':
    'Des frais sont encore estimés ({count}). Comptabilisez-les ou supprimez-les avant de clôturer.',
  'errors.imports.cost_not_carried':
    'Le prix de revient a changé. Reportez-le au stock avant de clôturer.',
  'errors.imports.nothing_to_carry': 'Le stock porte déjà ce prix de revient.',
  'errors.imports.no_exchange_difference':
    'Aucun écart de change à constater : la facture n’est pas encore payée ou elle est soldée.',
} as const;

export const importsErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.imports.file_locked': 'حالة ملف الاستيراد لم تعد تسمح بهذه العملية.',
    'errors.imports.has_posted_charges': 'بعض مصاريف هذا الملف مسجلة. ألغها أولا.',
    'errors.imports.nothing_to_receive': 'أضف فاتورة أجنبية واحدة على الأقل مع سلعها قبل الاستلام.',
    'errors.imports.measure_missing':
      'توزع إحدى المصاريف حسب الوزن أو الحجم، لكن هذا القياس ناقص في الأسطر: {lines}.',
    'errors.imports.reference_missing': 'أدخل الدائن ورقم الوثيقة وتاريخها قبل تسجيلها.',
    'errors.imports.tva_mismatch':
      'الرسم {tvaCode} المدخل يختلف عن الحساب بأكثر من 1 دج ({expected} دج).',
    'errors.imports.estimates_left':
      'لا تزال بعض المصاريف تقديرية ({count}). سجلها أو احذفها قبل الإقفال.',
    'errors.imports.cost_not_carried': 'تغير سعر التكلفة. رحله إلى المخزون قبل الإقفال.',
    'errors.imports.nothing_to_carry': 'المخزون يحمل سعر التكلفة هذا من قبل.',
    'errors.imports.no_exchange_difference':
      'لا يوجد فرق صرف لإثباته: الفاتورة لم تدفع بعد أو تمت تسويتها.',
  },
};
