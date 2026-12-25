export const JOURNALS = '/accounting/journals';
export const LEDGER = '/accounting/ledger';
export const TRIAL_BALANCE = '/accounting/trial-balance';
export const LETTERING = '/accounting/lettering';
export const STATEMENTS = '/accounting/statements';
export const PERIODS = '/accounting/periods';
export const CHART = '/accounting/chart';

export const entryHref = (id: string): string => `${JOURNALS}/${id}`;
export const ledgerHref = (code: string): string => `${LEDGER}/${code}`;
