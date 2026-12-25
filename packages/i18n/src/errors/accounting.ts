import type { Catalogs } from '../translate.js';

const fr = {
  'errors.accounting.unbalanced': 'Le total du débit doit être égal au total du crédit.',
  'errors.accounting.period_closed': 'La période comptable de cette date est clôturée.',
  'errors.accounting.period_missing': 'Aucun exercice comptable ne couvre cette date.',
  'errors.accounting.entry_posted':
    'Une écriture validée ne se modifie pas. Passez une écriture de contrepassation.',
  'errors.accounting.not_reversible':
    'Seule une écriture validée peut être contrepassée, et une seule fois.',
  'errors.accounting.account_not_usable': 'Ce compte n’accepte pas d’écriture.',
  'errors.accounting.partner_required':
    'Indiquez le tiers sur les comptes clients et fournisseurs.',
  'errors.accounting.account_in_use':
    'Ce compte est utilisé par des écritures, une règle ou une caisse.',
  'errors.accounting.rule_missing': 'Aucune règle de comptabilisation ne couvre cette opération.',
  'errors.accounting.source_unbalanced':
    'Les montants de la pièce ne s’équilibrent pas. Vérifiez-la avant de la comptabiliser.',
  'errors.accounting.period_not_ready':
    'Il reste des brouillons ou des opérations à comptabiliser dans cette période.',
  'errors.accounting.earlier_period_open': 'Traitez d’abord les périodes précédentes.',
  'errors.accounting.period_locked': 'Cette période est verrouillée définitivement.',
  'errors.accounting.lettering_mismatch':
    'Choisissez des lignes non lettrées du même compte et du même tiers.',
  'errors.accounting.lettering_unbalanced':
    'Les lignes choisies ne s’annulent pas. Confirmez pour un lettrage partiel.',
} as const;

export const accountingErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.accounting.unbalanced': 'يجب أن يتساوى مجموع المدين مع مجموع الدائن.',
    'errors.accounting.period_closed': 'الفترة المحاسبية لهذا التاريخ مقفلة.',
    'errors.accounting.period_missing': 'لا توجد سنة مالية تغطي هذا التاريخ.',
    'errors.accounting.entry_posted': 'لا يمكن تعديل قيد مصادق عليه. سجل قيدا عكسيا.',
    'errors.accounting.not_reversible': 'لا يُعكس إلا قيد مصادق عليه، ومرة واحدة فقط.',
    'errors.accounting.account_not_usable': 'لا يقبل هذا الحساب التقييد.',
    'errors.accounting.partner_required': 'حدد الطرف في حسابات الزبائن والموردين.',
    'errors.accounting.account_in_use': 'هذا الحساب مستعمل في قيود أو قاعدة أو صندوق.',
    'errors.accounting.rule_missing': 'لا توجد قاعدة تقييد لهذه العملية.',
    'errors.accounting.source_unbalanced': 'مبالغ الوثيقة غير متوازنة. راجعها قبل تقييدها.',
    'errors.accounting.period_not_ready': 'بقيت مسودات أو عمليات غير مقيدة في هذه الفترة.',
    'errors.accounting.earlier_period_open': 'عالج الفترات السابقة أولا.',
    'errors.accounting.period_locked': 'هذه الفترة مؤمنة نهائيا.',
    'errors.accounting.lettering_mismatch': 'اختر سطورا غير مطابقة من الحساب نفسه والطرف نفسه.',
    'errors.accounting.lettering_unbalanced':
      'السطور المختارة لا يلغي بعضها بعضا. أكد لإجراء مطابقة جزئية.',
  },
};
