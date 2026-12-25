import type { Catalogs } from '../translate.js';

const fr = {
  'errors.purchasing.supplier_blocked': 'Ce fournisseur est bloqué.',
  'errors.purchasing.supplier_reference_missing':
    'Saisissez le numéro et la date de la pièce du fournisseur.',
  'errors.purchasing.duplicate_supplier_number':
    'Une pièce de ce fournisseur porte déjà le numéro {number}.',
  'errors.purchasing.quantity_exceeds_source':
    'Ligne {lineNo} : la quantité dépasse ce qui reste sur la pièce d’origine ({remaining}).',
  'errors.purchasing.credit_exceeds_invoice':
    'Ligne {lineNo} : l’avoir dépasse ce qui reste sur la facture ({remaining} DA HT).',
  'errors.purchasing.supplier_tva_mismatch':
    'La TVA {tvaCode} saisie s’écarte de plus de 1 DA du calcul ({expected} DA).',
  'errors.purchasing.belongs_to_import':
    'Cette facture appartient à un dossier d’importation. Annulez-la depuis ce dossier.',
} as const;

export const purchasingErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.purchasing.supplier_blocked': 'هذا المورد موقوف.',
    'errors.purchasing.supplier_reference_missing': 'أدخل رقم وثيقة المورد وتاريخها.',
    'errors.purchasing.duplicate_supplier_number':
      'توجد وثيقة لهذا المورد تحمل الرقم {number} من قبل.',
    'errors.purchasing.quantity_exceeds_source':
      'السطر {lineNo}: الكمية تتجاوز المتبقي في الوثيقة الأصلية ({remaining}).',
    'errors.purchasing.credit_exceeds_invoice':
      'السطر {lineNo}: الإشعار الدائن يتجاوز المتبقي في الفاتورة ({remaining} دج خارج الرسم).',
    'errors.purchasing.supplier_tva_mismatch':
      'الرسم {tvaCode} المدخل يختلف عن الحساب بأكثر من 1 دج ({expected} دج).',
    'errors.purchasing.belongs_to_import': 'هذه الفاتورة تابعة لملف استيراد. ألغها من داخل الملف.',
  },
};
