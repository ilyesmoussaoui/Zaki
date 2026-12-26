import type { Catalogs } from '../translate.js';

const fr = {
  'errors.sales.credit_limit_exceeded': 'Cette vente dépasse le plafond de crédit du client.',
  'errors.sales.client_blocked': 'Ce client est bloqué.',
  'errors.sales.client_overdue': 'Ce client a des factures échues depuis trop longtemps.',
  'errors.sales.client_identity_incomplete':
    'Il manque des informations légales sur la fiche du client.',
  'errors.sales.client_unverified': 'Le RC et le NIF de ce client ne sont pas encore vérifiés.',
  'errors.sales.margin_below_minimum': 'Une ligne est vendue sous la marge minimale.',
  'errors.sales.price_override': 'Le prix d’une ligne diffère du tarif.',
  'errors.sales.total_changed': 'Le total a changé. Vérifiez le document avant de valider.',
  'errors.sales.quantity_exceeds_source':
    'La quantité dépasse ce qui reste sur le document d’origine.',
  'errors.sales.document_empty': 'Ajoutez au moins une ligne.',
  'errors.sales.bl_authorization_missing':
    'Il manque l’autorisation d’utiliser des bons de livraison. Ajoutez-la dans les informations de la société.',
  'errors.sales.recap_month_open':
    'Le mois n’est pas terminé. La facture récapitulative attend sa fin.',
  'errors.sales.already_paid':
    'Cette livraison a déjà été payée, en tout ou en partie. Rouvrez la facture pour voir ce qu’il reste à encaisser.',
  'errors.sales.recap_nothing_to_invoice':
    'Aucun bon de livraison à facturer pour ce client et ce mois.',
  'errors.sales.tax_exemption_missing':
    'Ce client n’a pas d’attestation d’exonération valable à cette date.',
} as const;

export const salesErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.sales.credit_limit_exceeded': 'تتجاوز هذه العملية سقف الائتمان الممنوح للزبون.',
    'errors.sales.client_blocked': 'هذا الزبون محظور.',
    'errors.sales.client_overdue': 'على هذا الزبون فواتير تجاوزت أجل الدفع المسموح.',
    'errors.sales.client_identity_incomplete': 'تنقص معلومات قانونية في بطاقة الزبون.',
    'errors.sales.client_unverified':
      'لم يتم بعد التحقق من السجل التجاري والرقم الجبائي لهذا الزبون.',
    'errors.sales.margin_below_minimum': 'أحد الأسطر مباع بأقل من الهامش الأدنى.',
    'errors.sales.price_override': 'سعر أحد الأسطر يختلف عن التعريفة.',
    'errors.sales.total_changed': 'تغير المجموع. راجع الوثيقة قبل المصادقة عليها.',
    'errors.sales.quantity_exceeds_source': 'تتجاوز الكمية ما تبقى في الوثيقة الأصلية.',
    'errors.sales.document_empty': 'أضف سطرا واحدا على الأقل.',
    'errors.sales.bl_authorization_missing':
      'رخصة استعمال وصولات التسليم غير مسجلة. أضفها في معلومات الشركة.',
    'errors.sales.recap_month_open': 'لم ينته الشهر بعد. تصدر الفاتورة الإجمالية عند نهايته.',
    'errors.sales.already_paid':
      'دُفع ثمن هذا التسليم كليا أو جزئيا. أعد فتح الفاتورة لمعرفة ما بقي للقبض.',
    'errors.sales.recap_nothing_to_invoice':
      'لا توجد وصولات تسليم للفوترة لهذا الزبون في هذا الشهر.',
    'errors.sales.tax_exemption_missing': 'لا يملك هذا الزبون شهادة إعفاء سارية في هذا التاريخ.',
  },
};
