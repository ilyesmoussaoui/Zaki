import { desktopMessages, type Catalogs } from '@zaki/i18n';
import { createUseT } from '@zaki/ui';

const fr = {
  ...desktopMessages.fr,
  'start.title': 'Votre serveur Zaki',
  'start.hint': 'À faire une seule fois sur ce poste.',
  'start.address': 'Adresse du serveur',
  'start.addressHint':
    'Affichée par le serveur à la fin de son installation. Par exemple : 192.168.1.10',
  'start.search': 'Chercher le serveur',
  'start.found': 'Serveur trouvé',
  'start.company': 'Entreprise',
  'start.noCompany': 'Pas encore activé',
  'start.cloud': 'Zaki en ligne',
  'start.code': 'Code du serveur',
  'start.compare':
    'Comparez ce code avec celui affiché par le serveur. S’il est différent, ne continuez pas : un autre appareil se fait passer pour lui.',
  'start.same': 'Le code est identique',
  'start.verified': 'Identité vérifiée par une autorité reconnue.',
  'start.open': 'Ouvrir Zaki',
  'start.other': 'Autre adresse',
};

const ar: typeof fr = {
  ...desktopMessages.ar,
  'start.title': 'خادم زكي الخاص بكم',
  'start.hint': 'تُجرى مرة واحدة فقط على هذا الجهاز.',
  'start.address': 'عنوان الخادم',
  'start.addressHint': 'يعرضه الخادم في نهاية تثبيته. مثال: 192.168.1.10',
  'start.search': 'البحث عن الخادم',
  'start.found': 'تم العثور على الخادم',
  'start.company': 'المؤسسة',
  'start.noCompany': 'لم يُفعَّل بعد',
  'start.cloud': 'زكي على الإنترنت',
  'start.code': 'رمز الخادم',
  'start.compare':
    'قارن هذا الرمز بالرمز الذي يعرضه الخادم. إن كان مختلفًا فلا تتابع: جهاز آخر ينتحل صفته.',
  'start.same': 'الرمز مطابق',
  'start.verified': 'تم التحقّق من الهوية بواسطة جهة معترف بها.',
  'start.open': 'فتح زكي',
  'start.other': 'عنوان آخر',
};

export const messages = { fr, ar } satisfies Catalogs<typeof fr>;
export const useT = createUseT(messages);
