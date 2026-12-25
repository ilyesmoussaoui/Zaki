import type { Catalogs } from '../translate.js';

const fr = {
  'errors.request.dossier_required': 'Choisissez la société dans laquelle vous travaillez.',
} as const;

export const coreErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.request.dossier_required': 'اختر الشركة التي تعمل عليها.',
  },
};
