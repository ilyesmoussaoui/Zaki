import type { Catalogs } from '../translate.js';

const fr = {
  'errors.printing.template_rejected':
    'Ce modèle ne peut pas être publié. Corrigez les points signalés dans l’aperçu.',
  'errors.printing.document_inconsistent':
    'Les totaux de ce document ne concordent pas. Il n’a pas été imprimé. Contactez le support.',
  'errors.printing.renderer_unavailable':
    'Le service PDF ne répond pas. Imprimez directement depuis le navigateur.',
} as const;

export const printingErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.printing.template_rejected':
      'لا يمكن نشر هذا النموذج. صحح النقاط المشار إليها في المعاينة.',
    'errors.printing.document_inconsistent':
      'مجاميع هذه الوثيقة غير متطابقة. لم تتم طباعتها. اتصل بالدعم.',
    'errors.printing.renderer_unavailable': 'خدمة PDF لا تستجيب. اطبع مباشرة من المتصفح.',
  },
};
