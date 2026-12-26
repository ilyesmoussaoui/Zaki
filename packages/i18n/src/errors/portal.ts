import type { Catalogs } from '../translate.js';

/** Read by the clients of a wholesaler, except the last one. */
const fr = {
  'errors.portal.invitation_invalid':
    'Cette invitation ne fonctionne plus. Demandez-en une nouvelle à votre fournisseur.',
  'errors.portal.ordering_closed':
    'Les commandes en ligne sont suspendues pour le moment. Contactez votre fournisseur.',
  'errors.portal.client_blocked':
    'Votre compte ne permet pas de commander pour le moment. Contactez votre fournisseur.',
  'errors.portal.below_minimum':
    'La commande minimale est de {minimum} DA HT. Votre panier est à {total} DA HT.',
  'errors.portal.total_changed':
    'Un prix a changé depuis l’affichage de votre panier. Vérifiez le nouveau total avant d’envoyer.',
  'errors.portal.lines_unavailable': 'Certains articles de votre panier ne sont plus disponibles.',
  'errors.portal.order_already_handled':
    'Votre fournisseur a déjà traité cette commande. Contactez-le pour la modifier.',
  'errors.portal.login_taken':
    'Ce téléphone ou cette adresse e-mail sert déjà à une autre personne du portail.',
} as const;

export const portalErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.portal.invitation_invalid': 'هذه الدعوة لم تعد صالحة. اطلب دعوة جديدة من مورّدك.',
    'errors.portal.ordering_closed': 'الطلب عبر الإنترنت متوقف حاليا. اتصل بمورّدك.',
    'errors.portal.client_blocked': 'حسابك لا يسمح بالطلب حاليا. اتصل بمورّدك.',
    'errors.portal.below_minimum':
      'الحد الأدنى للطلب هو {minimum} دج دون الرسم. سلتك بقيمة {total} دج دون الرسم.',
    'errors.portal.total_changed':
      'تغيّر أحد الأسعار منذ عرض سلتك. تحقق من المجموع الجديد قبل الإرسال.',
    'errors.portal.lines_unavailable': 'بعض منتجات سلتك لم تعد متوفرة.',
    'errors.portal.order_already_handled': 'عالج مورّدك هذه الطلبية من قبل. اتصل به لتغييرها.',
    'errors.portal.login_taken': 'رقم الهاتف أو البريد الإلكتروني هذا مستعمل لشخص آخر في البوابة.',
  },
};
