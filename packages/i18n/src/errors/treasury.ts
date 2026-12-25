import type { Catalogs } from '../translate.js';

const fr = {
  'errors.treasury.insufficient_funds': 'Le solde de ce compte ne suffit pas.',
  'errors.treasury.closing_overdue': 'Clôturez d’abord la journée précédente de cette caisse.',
  'errors.treasury.day_not_open': 'Cette journée est déjà clôturée ou n’a pas commencé.',
  'errors.treasury.expected_changed':
    'De nouvelles opérations ont été enregistrées. Vérifiez le solde attendu.',
  'errors.treasury.difference_reason_required': 'Expliquez l’écart de caisse.',
  'errors.treasury.total_changed': 'Le total a changé. Vérifiez les montants avant de valider.',
  'errors.treasury.over_allocated': 'Le montant affecté dépasse ce qui reste à régler.',
  'errors.treasury.cash_limit_reason_required':
    'Cette facture dépasse le plafond légal de paiement en espèces. Indiquez un motif pour continuer.',
} as const;

export const treasuryErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.treasury.insufficient_funds': 'رصيد هذا الحساب غير كاف.',
    'errors.treasury.closing_overdue': 'أقفل أولا اليوم السابق لهذا الصندوق.',
    'errors.treasury.day_not_open': 'هذا اليوم مقفل أو لم يبدأ بعد.',
    'errors.treasury.expected_changed': 'سُجلت عمليات جديدة. راجع الرصيد المنتظر.',
    'errors.treasury.difference_reason_required': 'اشرح سبب الفارق في الصندوق.',
    'errors.treasury.total_changed': 'تغير المجموع. راجع المبالغ قبل المصادقة.',
    'errors.treasury.over_allocated': 'يتجاوز المبلغ المخصص ما تبقى للتسديد.',
    'errors.treasury.cash_limit_reason_required':
      'تتجاوز هذه الفاتورة الحد القانوني للدفع نقدا. اذكر السبب للمتابعة.',
  },
};
