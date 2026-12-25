import { api } from '@zaki/contracts';
import { route } from '@zaki/ui/testing';
import { uuid, type MockArea } from './kit.js';
import { TVA } from './world.js';

const RULESET_ID = uuid();

export const fiscal: MockArea = () => [
  route(api.legalRates.forDate, () => ({
    id: RULESET_ID,
    code: 'DZ-EXEMPLE',
    version: 1,
    legalReference: 'Données d’exemple',
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    sha256: '0'.repeat(64),
    content: {
      tvaRates: Object.entries(TVA).map(([code, rate]) => ({
        code,
        rate,
        isExempt: code === 'EXO',
        legalMentionFr: null,
        legalMentionAr: null,
      })),
      stampBrackets: [],
      irgBrackets: [],
      contributionRates: [],
      paymentModes: [],
      parameters: [],
      g50Lines: [],
    },
  })),
];
