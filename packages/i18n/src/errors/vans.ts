import type { Catalogs } from '../translate.js';

const fr = {
  'errors.device.unauthenticated': 'Cet appareil n’est pas reconnu.',
  'errors.device.revoked': 'Cet appareil a été retiré par le bureau.',
  'errors.device.clock_skew': 'L’heure de l’appareil est incorrecte.',
  'errors.device.quarantined':
    'L’envoi de cet appareil est arrêté : un document ne correspond pas à son empreinte.',
} as const;

export const vansErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.device.unauthenticated': 'هذا الجهاز غير معروف.',
    'errors.device.revoked': 'سحب المكتب هذا الجهاز.',
    'errors.device.clock_skew': 'ساعة الجهاز غير صحيحة.',
    'errors.device.quarantined': 'توقف إرسال هذا الجهاز: وثيقة لا تطابق بصمتها.',
  },
};
