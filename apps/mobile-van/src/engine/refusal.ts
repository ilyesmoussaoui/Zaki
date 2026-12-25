/** Why the phone will not do something. The screen translates `refusal.<code>`. */
export type RefusalCode =
  | 'NO_TOUR'
  | 'TOUR_CLOSED'
  | 'SYNC_REQUIRED'
  | 'CLOCK_BEHIND'
  | 'DAY_NOT_CLOSED'
  | 'RULESET_MISSING'
  | 'READ_ONLY'
  | 'SERIES_MISSING'
  | 'EMPTY'
  | 'PRICE_MISSING'
  | 'STOCK_SHORT'
  | 'CLIENT_BLOCKED'
  | 'CLIENT_NOT_REGULAR'
  | 'CLIENT_IDENTITY_INCOMPLETE'
  | 'BL_NOT_AUTHORIZED'
  | 'CREDIT_LIMIT'
  | 'AMOUNT_INVALID'
  | 'AMOUNT_ABOVE_DEBT'
  | 'CASH_SHORT'
  | 'CHECKS_OFF'
  | 'REASON_REQUIRED';

export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    readonly params: Readonly<Record<string, string>> = {},
  ) {
    super(code);
    this.name = 'Refusal';
  }
}
