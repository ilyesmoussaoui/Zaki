import {
  commonMessages,
  entitlementMessages,
  surfaceMessages,
  type Catalog,
  type Catalogs,
  type CompleteTranslation,
  type Translator,
} from '@zaki/i18n';
import { createUseT } from '@zaki/ui';

const fr = {
  'shell.home': 'Accueil',
  'shell.menu': 'Menu principal',
  'shell.company': 'Société ouverte',
  'shell.goTo': 'Aller à',
  'shell.goToHint': 'Tapez le nom d’une page',
  'shell.goToNone': 'Aucune page ne porte ce nom.',
  'shell.keys': 'Touches',
  'keys.enter': 'Valider, cellule suivante',
  'keys.tab': 'Champ suivant',
  'keys.escape': 'Fermer',
  'keys.scanner': 'Un code-barres scanné est reconnu partout, sans cliquer dans un champ.',

  'login.title': 'Connexion',
  'login.tenant': 'Code entreprise',
  'login.tenantHint': 'Donné à l’ouverture du compte. Par exemple : tell-negoce.',
  'login.otherTenant': 'Changer',
  'login.enter': 'Se connecter',
  'login.forgotten': 'Mot de passe oublié ? Demandez-en un nouveau au propriétaire du compte.',
  'login.locked': {
    one: 'Trop d’essais. Réessayez dans {count} minute.',
    other: 'Trop d’essais. Réessayez dans {count} minutes.',
  },
  'newPassword.title': 'Votre mot de passe',
  'newPassword.hint': 'Bienvenue {name}. Remplacez le mot de passe provisoire par le vôtre.',
  'newPassword.temporary': 'Mot de passe provisoire',
  'newPassword.next': 'Nouveau mot de passe',
  'newPassword.rule': '10 caractères au moins. Une phrase courte convient très bien.',
  'newPassword.save': 'Enregistrer et entrer',

  'banner.offline': 'Serveur injoignable',
  'banner.offlineHint': 'Ce qui est à l’écran reste lisible. Nouvel essai toutes les 5 secondes.',
  'banner.offlineCopy':
    'Listes copiées le {time}. Rien ne peut être validé avant le retour du serveur.',
  'banner.support': '{agent}, du support Zaki, consulte ce compte',
  'banner.supportHint': 'Lecture seule jusqu’au {time}. Motif : {reason}',
  'banner.readOnly':
    'Compte en lecture seule. Consultation, avoirs, clôtures et exports restent possibles.',
  'banner.archived': 'Compte archivé. Seuls les exports restent possibles.',
  'banner.licenceGrace':
    'La licence de ce serveur a expiré. Lecture seule à partir du {date} : connectez-le à Internet ou appelez le support.',
  'banner.licenceLapsed':
    'La licence de ce serveur est échue. Lecture seule jusqu’à son renouvellement.',
  'banner.licenceMissing': 'Aucune licence sur ce serveur. Lecture seule jusqu’à son installation.',
  'banner.clock': 'L’horloge du serveur est en retard. Corrigez-la avant de valider un document.',

  'planned.text': 'Cet écran n’est pas encore construit.',
  'planned.2': 'Il arrive en phase 2, avec les articles, le stock et la vente.',
  'planned.3': 'Il arrive en phase 3, avec la caisse et la fiscalité.',
  'planned.4': 'Il arrive en phase 4, avec les lots, les camions et les alertes.',
  'planned.5': 'Il arrive en phase 5, avec l’import, la paie et la comptabilité.',
  'notFound.title': 'Page introuvable',
  'notFound.text': 'Cette adresse ne mène à rien. Repartez du menu.',

  'account.passwordHint': 'Le changer ferme vos autres sessions.',
  'account.currentPassword': 'Mot de passe actuel',
  'account.changePassword': 'Changer le mot de passe',
  'account.passwordChanged': 'Mot de passe changé.',
  'account.pin': 'Code PIN',
  'account.pinHint': 'Pour autoriser une action sur le poste d’un vendeur, sans vous connecter.',
  'account.newPin': 'Nouveau code, 6 chiffres',
  'account.savePin': 'Enregistrer le code',
  'account.pinSaved': 'Code PIN enregistré.',

  'approval.title': 'Accord d’un responsable',
  'approval.who': 'Identifiant du responsable',
  'approval.allow': 'Autoriser',

  'station.keys': 'Touches de fonction',
  'station.keysHint': 'Appuyez sur chacune. Sur un portable, il faut parfois tenir Fn.',
  'station.F2': 'Chercher un article',
  'station.F4': 'Chercher un client',
  'station.F6': 'Changer d’unité',
  'station.F7': 'Choisir un lot',
  'station.F8': 'Remise sur la ligne',
  'station.F9': 'Valider et imprimer',
  'station.press': 'À tester',
  'station.received': 'Reçue',
  'station.scanner': 'Lecteur de codes-barres',
  'station.scannerHint': 'Scannez un article, sans cliquer nulle part.',
  'station.noScan': 'Rien reçu. Le lecteur doit envoyer Entrée après le code.',

  'users.search': 'Nom ou identifiant',
  'users.new': 'Nouvel utilisateur',
  'users.create': 'Créer l’utilisateur',
  'users.none': 'Personne ne correspond',
  'users.role': 'Rôle',
  'users.roles': 'Rôles',
  'users.chooseRole': 'Choisir un rôle',
  'users.addRole': 'Ajouter un rôle',
  'users.where': 'Société',
  'users.everywhere': 'Toutes les sociétés',
  'users.nameAr': 'Nom en arabe',
  'users.phone': 'Téléphone',
  'users.status': 'État',
  'users.lastLogin': 'Dernière connexion',
  'users.INVITED': 'Jamais connecté',
  'users.ACTIVE': 'Actif',
  'users.LOCKED': 'Bloqué',
  'users.DISABLED': 'Désactivé',
  'users.saved': 'Utilisateur enregistré.',
  'users.resetPassword': 'Nouveau mot de passe',
  'users.disable': 'Désactiver',
  'users.enable': 'Réactiver',
  'users.disableHint': 'Désactiver ferme ses sessions tout de suite.',

  'roles.new': 'Nouveau rôle',
  'roles.users': { one: '{count} personne', other: '{count} personnes' },
  'roles.system': 'Rôle fourni par Zaki. Copiez-le pour l’adapter.',
  'roles.custom': 'Rôle créé par votre société.',
  'roles.copy': 'Copier',
  'roles.nameFr': 'Nom en français',
  'roles.nameAr': 'Nom en arabe',
  'roles.sensitive': 'Sensible',
  'roles.notYours': 'Vous n’avez pas ce droit, vous ne pouvez pas le donner.',
  'roles.saved': 'Rôle enregistré.',
  'roles.remove': 'Supprimer le rôle',
  'roles.removed': 'Rôle supprimé.',

  'year.before': 'Année précédente',
  'year.after': 'Année suivante',
  'month.label': 'Mois',
  'file.choose': 'Choisir un fichier',
  'period.label': 'Période',
  'period.any': 'Toutes les dates',
  'period.today': 'Aujourd’hui',
  'period.month': 'Ce mois',
  'period.last': 'Mois dernier',
} as const;

const ar: Catalogs<typeof fr>['ar'] = {
  'shell.home': 'الرئيسية',
  'shell.menu': 'القائمة الرئيسية',
  'shell.company': 'الشركة المفتوحة',
  'shell.goTo': 'انتقال إلى',
  'shell.goToHint': 'اكتب اسم الصفحة',
  'shell.goToNone': 'لا توجد صفحة بهذا الاسم.',
  'shell.keys': 'المفاتيح',
  'keys.enter': 'تأكيد، الخانة التالية',
  'keys.tab': 'الحقل التالي',
  'keys.escape': 'إغلاق',
  'keys.scanner': 'يُتعرف على الباركود الممسوح في أي مكان، دون النقر في حقل.',

  'login.title': 'تسجيل الدخول',
  'login.tenant': 'رمز المؤسسة',
  'login.tenantHint': 'سُلّم لك عند فتح الحساب. مثال: tell-negoce.',
  'login.otherTenant': 'تغيير',
  'login.enter': 'دخول',
  'login.forgotten': 'نسيت كلمة المرور؟ اطلب كلمة جديدة من مالك الحساب.',
  'login.locked': {
    one: 'محاولات كثيرة. أعد المحاولة بعد دقيقة.',
    two: 'محاولات كثيرة. أعد المحاولة بعد دقيقتين.',
    few: 'محاولات كثيرة. أعد المحاولة بعد {count} دقائق.',
    many: 'محاولات كثيرة. أعد المحاولة بعد {count} دقيقة.',
    other: 'محاولات كثيرة. أعد المحاولة بعد {count} دقيقة.',
  },
  'newPassword.title': 'كلمة مرورك',
  'newPassword.hint': 'مرحبا {name}. استبدل كلمة المرور المؤقتة بكلمتك.',
  'newPassword.temporary': 'كلمة المرور المؤقتة',
  'newPassword.next': 'كلمة المرور الجديدة',
  'newPassword.rule': '10 أحرف على الأقل. جملة قصيرة تفي بالغرض.',
  'newPassword.save': 'حفظ ودخول',

  'banner.offline': 'تعذر الوصول إلى الخادم',
  'banner.offlineHint': 'يبقى ما على الشاشة مقروءا. محاولة جديدة كل 5 ثوان.',
  'banner.offlineCopy': 'قوائم منسوخة في {time}. لا يمكن المصادقة على شيء قبل عودة الخادم.',
  'banner.support': '{agent} من دعم زكي يطلع على هذا الحساب',
  'banner.supportHint': 'قراءة فقط إلى غاية {time}. السبب: {reason}',
  'banner.readOnly':
    'الحساب للقراءة فقط. تبقى المراجعة والإشعارات الدائنة والإقفال والتصدير ممكنة.',
  'banner.archived': 'حساب مؤرشف. يبقى التصدير فقط ممكنا.',
  'banner.licenceGrace':
    'انتهت رخصة هذا الخادم. قراءة فقط ابتداء من {date}: صله بالإنترنت أو اتصل بالدعم.',
  'banner.licenceLapsed': 'رخصة هذا الخادم منقضية. قراءة فقط إلى حين تجديدها.',
  'banner.licenceMissing': 'لا توجد رخصة على هذا الخادم. قراءة فقط إلى حين تنصيبها.',
  'banner.clock': 'ساعة الخادم متأخرة. صححها قبل المصادقة على أي وثيقة.',

  'planned.text': 'لم تُبنَ هذه الشاشة بعد.',
  'planned.2': 'تأتي في المرحلة 2 مع المنتجات والمخزون والبيع.',
  'planned.3': 'تأتي في المرحلة 3 مع الصندوق والجباية.',
  'planned.4': 'تأتي في المرحلة 4 مع الحصص والشاحنات والتنبيهات.',
  'planned.5': 'تأتي في المرحلة 5 مع الاستيراد والأجور والمحاسبة.',
  'notFound.title': 'الصفحة غير موجودة',
  'notFound.text': 'هذا العنوان لا يؤدي إلى أي صفحة. عد إلى القائمة.',

  'account.passwordHint': 'تغييرها يغلق جلساتك الأخرى.',
  'account.currentPassword': 'كلمة المرور الحالية',
  'account.changePassword': 'تغيير كلمة المرور',
  'account.passwordChanged': 'تغيرت كلمة المرور.',
  'account.pin': 'رمز PIN',
  'account.pinHint': 'للسماح بعملية على جهاز بائع دون تسجيل دخولك.',
  'account.newPin': 'رمز جديد من 6 أرقام',
  'account.savePin': 'حفظ الرمز',
  'account.pinSaved': 'حُفظ رمز PIN.',

  'approval.title': 'موافقة مسؤول',
  'approval.who': 'اسم مستخدم المسؤول',
  'approval.allow': 'السماح',

  'station.keys': 'مفاتيح الوظائف',
  'station.keysHint': 'اضغط كل مفتاح. في الحاسوب المحمول يلزم أحيانا الضغط على Fn.',
  'station.F2': 'البحث عن منتج',
  'station.F4': 'البحث عن زبون',
  'station.F6': 'تغيير الوحدة',
  'station.F7': 'اختيار حصة',
  'station.F8': 'تخفيض على السطر',
  'station.F9': 'مصادقة وطباعة',
  'station.press': 'للتجربة',
  'station.received': 'وصل',
  'station.scanner': 'قارئ الباركود',
  'station.scannerHint': 'امسح منتجا دون النقر في أي مكان.',
  'station.noScan': 'لم يصل شيء. يجب أن يرسل القارئ مفتاح Entrée بعد الرمز.',

  'users.search': 'الاسم أو اسم المستخدم',
  'users.new': 'مستخدم جديد',
  'users.create': 'إنشاء المستخدم',
  'users.none': 'لا أحد مطابق',
  'users.role': 'الدور',
  'users.roles': 'الأدوار',
  'users.chooseRole': 'اختر دورا',
  'users.addRole': 'إضافة دور',
  'users.where': 'الشركة',
  'users.everywhere': 'كل الشركات',
  'users.nameAr': 'الاسم بالعربية',
  'users.phone': 'الهاتف',
  'users.status': 'الحالة',
  'users.lastLogin': 'آخر دخول',
  'users.INVITED': 'لم يدخل بعد',
  'users.ACTIVE': 'نشط',
  'users.LOCKED': 'محظور',
  'users.DISABLED': 'معطل',
  'users.saved': 'حُفظ المستخدم.',
  'users.resetPassword': 'كلمة مرور جديدة',
  'users.disable': 'تعطيل',
  'users.enable': 'إعادة التفعيل',
  'users.disableHint': 'التعطيل يغلق جلساته فورا.',

  'roles.new': 'دور جديد',
  'roles.users': {
    zero: 'لا أحد',
    one: 'شخص واحد',
    two: 'شخصان',
    few: '{count} أشخاص',
    many: '{count} شخصا',
    other: '{count} شخص',
  },
  'roles.system': 'دور يوفره زكي. انسخه لتكييفه.',
  'roles.custom': 'دور أنشأته شركتك.',
  'roles.copy': 'نسخ',
  'roles.nameFr': 'الاسم بالفرنسية',
  'roles.nameAr': 'الاسم بالعربية',
  'roles.sensitive': 'حساس',
  'roles.notYours': 'لا تملك هذا الحق ولا يمكنك منحه.',
  'roles.saved': 'حُفظ الدور.',
  'roles.remove': 'حذف الدور',
  'roles.removed': 'حُذف الدور.',
  'file.choose': 'اختيار ملف',

  'year.before': 'السنة السابقة',
  'year.after': 'السنة التالية',
  'month.label': 'الشهر',
  'period.label': 'الفترة',
  'period.any': 'كل التواريخ',
  'period.today': 'اليوم',
  'period.month': 'هذا الشهر',
  'period.last': 'الشهر الماضي',
};

const shared = {
  fr: { ...commonMessages.fr, ...entitlementMessages.fr, ...surfaceMessages.fr },
  ar: { ...commonMessages.ar, ...entitlementMessages.ar, ...surfaceMessages.ar },
};
const source = { ...shared.fr, ...fr };
export const messages: Catalogs<typeof source> = {
  fr: source,
  ar: { ...shared.ar, ...ar },
};
export type T = Translator<typeof source>;
export const useT = createUseT(messages);

/**
 * The words of one area, in its own file so that teams do not meet in this one. The common
 * words and the names of pages come with them.
 */
export function defineAreaMessages<const Own extends Catalog>(
  own: Own,
  arabic: CompleteTranslation<Own>,
) {
  const catalogs: Catalogs<typeof shared.fr & Own> = {
    fr: { ...shared.fr, ...own },
    ar: { ...shared.ar, ...arabic },
  };
  return { catalogs, useT: createUseT(catalogs) };
}

/** For searching: no accents, no case, no Arabic vowel marks, one form of alef. */
export const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[أإآٱ]/g, 'ا')
    .toLowerCase();
