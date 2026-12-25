import type { Catalogs } from './translate.js';

/** Codes of the desktop application, apps/desktop/src-tauri/src/error.rs. */
const fr = {
  'desktop.address_invalid': 'Cette adresse n’est pas valable. Exemple : 192.168.1.10',
  'desktop.server_unreachable':
    'Aucun serveur ne répond à cette adresse. Vérifiez l’adresse et le câble réseau.',
  'desktop.not_zaki': 'Un autre programme répond à cette adresse. Ce n’est pas un serveur Zaki.',
  'desktop.certificate_unknown':
    'L’identité de ce serveur ne peut pas être vérifiée. Ne continuez pas et appelez votre fournisseur.',
  'desktop.printer_not_chosen':
    'Aucune imprimante n’est choisie. Choisissez-la dans Paramètres, Poste de travail.',
  'desktop.printer_failed':
    'L’imprimante ne répond pas. Vérifiez le papier, le câble et l’alimentation.',
  'desktop.failed': 'L’opération n’a pas abouti sur ce poste. Réessayez.',
};

const ar: typeof fr = {
  'desktop.address_invalid': 'هذا العنوان غير صالح. مثال: 192.168.1.10',
  'desktop.server_unreachable':
    'لا يوجد خادم يستجيب على هذا العنوان. تحقّق من العنوان ومن كابل الشبكة.',
  'desktop.not_zaki': 'برنامج آخر يستجيب على هذا العنوان. ليس خادم زكي.',
  'desktop.certificate_unknown': 'لا يمكن التحقّق من هوية هذا الخادم. لا تتابع واتّصل بالمورّد.',
  'desktop.printer_not_chosen': 'لم يتم اختيار أي طابعة. اخترها في الإعدادات، محطة العمل.',
  'desktop.printer_failed': 'الطابعة لا تستجيب. تحقّق من الورق والكابل والكهرباء.',
  'desktop.failed': 'لم تكتمل العملية على هذا الجهاز. حاول مرة أخرى.',
};

export const desktopMessages = { fr, ar } satisfies Catalogs<typeof fr>;
