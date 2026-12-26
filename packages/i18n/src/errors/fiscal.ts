import type { Catalogs } from '../translate.js';

const fr = {
  'errors.fiscal.date_regression': 'La date précède celle du dernier document de la série.',
  'errors.fiscal.series_closed': 'Cette série de numéros est fermée.',
  'errors.fiscal.period_filed': 'La déclaration de ce mois est déjà déposée.',
  'errors.fiscal.node_missing':
    'Aucun serveur n’est autorisé à émettre les documents de la société.',
  'errors.fiscal.wrong_node': 'Les documents de cette société sont émis par un autre serveur.',
  'errors.fiscal.number_not_next': 'Le numéro reçu ne suit pas le dernier numéro de la série.',
  'errors.fiscal.checks_blocking': 'Corrigez d’abord les points bloquants.',
  'errors.fiscal.figures_changed':
    'De nouvelles opérations ont modifié les montants. Vérifiez la déclaration.',
  'errors.fiscal.credit_not_editable': 'Ce crédit vient de la déclaration du mois précédent.',
  'errors.fiscal.gap_explanation_required': 'Expliquez l’écart avec les déclarations G50.',
  'errors.fiscal.previous_month_open': 'Déposez d’abord la déclaration du mois précédent.',
  'errors.audit.chain_missing':
    'La chaîne de sécurité de la société a disparu, alors que ses documents sont là. Prévenez votre fournisseur.',
  'errors.audit.chain_not_active': 'La chaîne de sécurité de la société est fermée.',
  'errors.audit.clock_behind':
    'L’horloge du serveur est en retard sur le dernier document. Corrigez la date et l’heure.',
  'errors.audit.link_broken': 'Un document reçu ne suit pas la chaîne de sécurité.',
} as const;

export const fiscalErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.fiscal.date_regression': 'التاريخ سابق لتاريخ آخر وثيقة في السلسلة.',
    'errors.fiscal.series_closed': 'سلسلة الأرقام هذه مغلقة.',
    'errors.fiscal.period_filed': 'تم إيداع تصريح هذا الشهر.',
    'errors.fiscal.node_missing': 'لا يوجد خادم مخول بإصدار وثائق الشركة.',
    'errors.fiscal.wrong_node': 'يصدر خادم آخر وثائق هذه الشركة.',
    'errors.fiscal.number_not_next': 'الرقم المستلم لا يتبع آخر رقم في السلسلة.',
    'errors.fiscal.checks_blocking': 'صحح أولا النقاط المانعة.',
    'errors.fiscal.figures_changed': 'غيرت عمليات جديدة المبالغ. راجع التصريح.',
    'errors.fiscal.credit_not_editable': 'يأتي هذا الرصيد من تصريح الشهر السابق.',
    'errors.fiscal.gap_explanation_required': 'اشرح الفارق مع تصريحات G50.',
    'errors.fiscal.previous_month_open': 'أودع أولا تصريح الشهر السابق.',
    'errors.audit.chain_missing':
      'اختفت سلسلة أمان الشركة بينما وثائقها موجودة. أبلغ مزود البرنامج.',
    'errors.audit.chain_not_active': 'سلسلة أمان الشركة مغلقة.',
    'errors.audit.clock_behind': 'ساعة الخادم متأخرة عن آخر وثيقة. صحح التاريخ والوقت.',
    'errors.audit.link_broken': 'وثيقة مستلمة لا تتبع سلسلة الأمان.',
  },
};
