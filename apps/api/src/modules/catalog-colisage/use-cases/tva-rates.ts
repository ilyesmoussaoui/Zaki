import { AppError } from '../../../platform/kernel/index.js';
import type { FiscalDz } from '../../fiscal-dz/index.js';
import type { TvaRates } from '../ports.js';
import { amount } from '../presenter.js';
import { D } from '../domain/decimal.js';

/** TVA rates of the ruleset in force. Empty before one is published, so products can be typed in. */
export const tvaRatesFrom = (fiscal: Pick<FiscalDz, 'rulesetOn'>): TvaRates => ({
  async on(tx, date) {
    try {
      const { tvaRates } = await fiscal.rulesetOn(tx, date);
      return new Map(tvaRates.map((row) => [row.code, amount(D(row.rate))]));
    } catch (error) {
      if (error instanceof AppError && error.code === 'fiscal.ruleset_missing') return new Map();
      throw error;
    }
  },
});
