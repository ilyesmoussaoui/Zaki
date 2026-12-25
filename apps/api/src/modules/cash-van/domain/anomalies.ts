import type { $Enums } from '../../../platform/database/index.js';

const KINDS: Readonly<Record<string, $Enums.AnomalyKind>> = {
  CREDIT_LIMIT_EXCEEDED: 'CREDIT_LIMIT_EXCEEDED',
  van_stock_negative: 'NEGATIVE_STOCK',
  PRICE_BELOW_MINIMUM: 'PRICE_BELOW_MINIMUM',
  UNKNOWN_PARTNER: 'UNKNOWN_PARTNER',
  CLOSED_PERIOD: 'CLOSED_PERIOD',
  CLOCK_SKEW: 'CLOCK_SKEW',
};

export const anomalyKind = (code: string): $Enums.AnomalyKind => KINDS[code] ?? 'OTHER';

/** Beyond this, a phone that dates its documents in the future is worth a look. */
export const CLOCK_TOLERANCE_MS = 5 * 60_000;
