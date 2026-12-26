import type { Catalogs } from '../translate.js';

const fr = {
  'errors.device.unauthenticated': 'Cet appareil n’est pas reconnu.',
  'errors.device.revoked': 'Cet appareil a été retiré par le bureau.',
  'errors.device.clock_skew': 'L’heure de l’appareil est incorrecte.',
  'errors.device.quarantined':
    'L’envoi de cet appareil est arrêté : un document ne correspond pas à son empreinte.',
  'errors.device.invitation_invalid':
    'Ce code n’est pas valable. Demandez-en un nouveau au bureau.',
  'errors.van.device_in_use': 'Ce camion a déjà un téléphone ({device}). Retirez-le d’abord.',
  'errors.van.device_has_open_tour':
    'La tournée {tour} est en cours : ce que le téléphone n’a pas encore envoyé serait perdu.',
  'errors.van.device_missing': 'Ce camion n’a pas de téléphone en service.',
  'errors.van.busy': 'La tournée {tour} de ce camion n’est pas terminée.',
  'errors.van.cannot_sell':
    'Ce camion ne pourrait rien vendre : l’autorisation de livrer sur bon de livraison manque dans la fiche société.',
  'errors.van.driver_not_ready':
    'Cette personne ne peut pas conduire une tournée : il lui faut le rôle de chauffeur et un compte utilisateur.',
  'errors.van.tour_not_returned':
    'Le chauffeur n’a pas encore clôturé cette tournée sur son téléphone.',
} as const;

export const vansErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.device.unauthenticated': 'هذا الجهاز غير معروف.',
    'errors.device.revoked': 'سحب المكتب هذا الجهاز.',
    'errors.device.clock_skew': 'ساعة الجهاز غير صحيحة.',
    'errors.device.quarantined': 'توقف إرسال هذا الجهاز: وثيقة لا تطابق بصمتها.',
    'errors.device.invitation_invalid': 'هذا الرمز غير صالح. اطلب رمزا جديدا من المكتب.',
    'errors.van.device_in_use': 'لهذه الشاحنة هاتف من قبل ({device}). اسحبه أولا.',
    'errors.van.device_has_open_tour': 'الجولة {tour} جارية: سيضيع ما لم يرسله الهاتف بعد.',
    'errors.van.device_missing': 'ليس لهذه الشاحنة هاتف في الخدمة.',
    'errors.van.busy': 'لم تنته الجولة {tour} لهذه الشاحنة.',
    'errors.van.cannot_sell':
      'لن تتمكن هذه الشاحنة من بيع أي شيء: رخصة التسليم بوصل ناقصة في بيانات الشركة.',
    'errors.van.driver_not_ready': 'لا يمكن لهذا الشخص قيادة جولة: يلزمه دور السائق وحساب مستخدم.',
    'errors.van.tour_not_returned': 'لم يقفل السائق هذه الجولة على هاتفه بعد.',
  },
};
