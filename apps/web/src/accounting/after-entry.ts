import { api } from '@zaki/contracts';
import { useLocation } from 'wouter';
import { JOURNALS } from './paths.js';

export const AFTER_ENTRY = [
  api.journalEntries.list,
  api.journalEntries.get,
  api.accountingPeriods.years,
  api.accountingControls.get,
  api.accountLedger.get,
  api.trialBalance.get,
  api.trialBalance.partners,
  api.lettering.lines,
  api.lettering.partners,
  api.financialStatements.get,
];

/** Back to the page the entry was opened from, which may be the ledger or the balance. */
export function useLeave() {
  const [, navigate] = useLocation();
  return () => {
    if (window.history.length > 1 && window.history.state !== null) window.history.back();
    else navigate(JOURNALS);
  };
}
