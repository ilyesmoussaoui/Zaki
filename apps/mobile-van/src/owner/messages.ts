import { commonMessages, type CompleteTranslation } from '@zaki/i18n';
import { createUseT } from '@zaki/ui';

const fr = {
  'login.title': 'Votre entreprise ce soir',
  'login.below': 'Les mêmes identifiants qu’au bureau.',
  'login.tenant': 'Code entreprise',
  'login.username': 'Identifiant',
  'login.enter': 'Entrer',
  'login.locked': {
    one: 'Trop d’essais. Réessayez dans {count} minute.',
    other: 'Trop d’essais. Réessayez dans {count} minutes.',
  },
  'login.driver': 'Je suis chauffeur',
  'closed.title': 'Tableau non ouvert',
  'closed.text': 'Ce compte ne donne pas accès au tableau du propriétaire.',
  'closed.password': 'Choisissez d’abord votre mot de passe sur l’ordinateur du bureau.',
  'account.title': 'Compte',
  'account.company': 'Société affichée',
  'account.install':
    'Pour ouvrir ce tableau d’un geste, ajoutez Zaki à l’écran d’accueil depuis le menu du navigateur.',
  'alerts.title': 'Alertes',
  'alerts.none': 'Aucune alerte.',
} as const;

const ar: CompleteTranslation<typeof fr> = {
  'login.title': 'مؤسستكم هذا المساء',
  'login.below': 'نفس بيانات الدخول المستعملة في المكتب.',
  'login.tenant': 'رمز المؤسسة',
  'login.username': 'اسم المستخدم',
  'login.enter': 'دخول',
  'login.locked': {
    one: 'محاولات كثيرة. أعيدوا بعد دقيقة.',
    two: 'محاولات كثيرة. أعيدوا بعد دقيقتين.',
    few: 'محاولات كثيرة. أعيدوا بعد {count} دقائق.',
    many: 'محاولات كثيرة. أعيدوا بعد {count} دقيقة.',
    other: 'محاولات كثيرة. أعيدوا بعد {count} دقيقة.',
  },
  'login.driver': 'أنا سائق',
  'closed.title': 'اللوحة غير مفتوحة',
  'closed.text': 'هذا الحساب لا يتيح الاطلاع على لوحة المالك.',
  'closed.password': 'اختاروا أولا كلمة السر على حاسوب المكتب.',
  'account.title': 'الحساب',
  'account.company': 'المؤسسة المعروضة',
  'account.install': 'لفتح هذه اللوحة بلمسة، أضيفوا زكي إلى الشاشة الرئيسية من قائمة المتصفح.',
  'alerts.title': 'التنبيهات',
  'alerts.none': 'لا تنبيهات.',
};

export const useT = createUseT({
  fr: { ...commonMessages.fr, ...fr },
  ar: { ...commonMessages.ar, ...ar },
});
