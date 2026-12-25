import type { Catalogs } from '../translate.js';

const fr = {
  'errors.node.code_invalid':
    'Ce code d’activation n’est pas valable. Demandez un nouveau code à votre fournisseur.',
  'errors.node.already_activated': 'Ce serveur est déjà activé.',
  'errors.node.activation_running': 'L’activation est déjà en cours.',
  'errors.node.file_invalid': 'Ce fichier est endommagé ou n’est pas destiné à ce serveur.',
  'errors.node.backup_behind_cloud':
    'Le cloud contient des données plus récentes que cette sauvegarde. Restaurez depuis le cloud.',
  'errors.node.backup_diverged':
    'Cette sauvegarde ne correspond pas aux données du cloud. Contactez votre fournisseur.',
  'errors.tenant.managed_by_server':
    'Cette société est gérée par son propre serveur. Faites la modification sur ce serveur.',
  'errors.node.batch_out_of_order': 'Un envoi manque : le cloud attend l’envoi n° {expected}.',
  'errors.node.diverged':
    'Le serveur et le cloud ne sont plus d’accord. Contactez votre fournisseur.',
  'errors.node.batch_refused':
    'Le cloud a refusé un envoi. Vos données restent sur ce serveur. Contactez votre fournisseur.',
  'errors.node.cloud_outdated':
    'Le cloud doit d’abord être mis à jour. L’envoi reprendra tout seul.',
  'errors.node.cloud_unreachable':
    'Le cloud ne répond pas. Vérifiez la connexion Internet, ou utilisez une clé USB.',
} as const;

export const nodesErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.node.code_invalid': 'رمز التفعيل غير صالح. اطلب رمزًا جديدًا من المورّد.',
    'errors.node.already_activated': 'هذا الخادم مفعّل من قبل.',
    'errors.node.activation_running': 'التفعيل جارٍ.',
    'errors.node.file_invalid': 'هذا الملف تالف أو غير مخصص لهذا الخادم.',
    'errors.node.backup_behind_cloud':
      'في السحابة بيانات أحدث من هذه النسخة الاحتياطية. استعد البيانات من السحابة.',
    'errors.node.backup_diverged':
      'هذه النسخة الاحتياطية لا تطابق بيانات السحابة. اتصل بالمورّد.',
    'errors.tenant.managed_by_server': 'تُدار هذه الشركة من خادمها الخاص. قم بالتعديل على ذلك الخادم.',
    'errors.node.batch_out_of_order': 'إرسال ناقص: تنتظر السحابة الإرسال رقم {expected}.',
    'errors.node.diverged': 'لم يعد الخادم والسحابة متطابقين. اتصل بالمورّد.',
    'errors.node.batch_refused':
      'رفضت السحابة أحد الإرسالات. تبقى بياناتك على هذا الخادم. اتصل بالمورّد.',
    'errors.node.cloud_outdated': 'يجب تحديث السحابة أولًا. سيُستأنف الإرسال تلقائيًا.',
    'errors.node.cloud_unreachable':
      'السحابة لا تستجيب. تحقق من الاتصال بالإنترنت أو استعمل مفتاح USB.',
  },
};
