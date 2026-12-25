import type { Catalogs } from '../translate.js';

const fr = {
  'errors.owner.channel_unavailable':
    "Ce moyen d'envoi n'est pas encore configuré sur votre installation. Contactez votre fournisseur Zaki.",
  'errors.owner.code_refused':
    'Ce code est faux ou périmé. Vérifiez-le, ou ajoutez le numéro une nouvelle fois.',
  'errors.owner.message_not_delivered':
    "Le message n'est pas arrivé. Vérifiez le destinataire, puis réessayez.",
  'errors.owner.address_refused':
    "Cette adresse n'est pas acceptée. Elle doit commencer par https et être publique.",
  'errors.owner.channel_not_confirmed': "Confirmez d'abord ce destinataire.",
} as const;

export const reportsErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.owner.channel_unavailable':
      'وسيلة الإرسال هذه غير مهيأة بعد في نظامكم. اتصلوا بمورد زكي.',
    'errors.owner.code_refused':
      'الرمز خاطئ أو منتهي الصلاحية. تحققوا منه أو أضيفوا الرقم من جديد.',
    'errors.owner.message_not_delivered': 'لم تصل الرسالة. تحققوا من المستقبل ثم أعيدوا المحاولة.',
    'errors.owner.address_refused': 'هذا العنوان غير مقبول. يجب أن يبدأ بـ https وأن يكون عموميا.',
    'errors.owner.channel_not_confirmed': 'أكدوا هذا المستقبل أولا.',
  },
};
