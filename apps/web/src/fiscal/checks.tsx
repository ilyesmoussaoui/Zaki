import type { api } from '@zaki/contracts';
import { formatAmount, formatInstant } from '@zaki/i18n';
import { CheckList, GoLink, type Check, type CheckTone } from '@zaki/ui';
import { monthName } from './months.js';
import { useT } from './messages.js';

type DeclarationCheck = api.DeclarationCheck;

const TONES: Record<DeclarationCheck['severity'], CheckTone> = {
  BLOCKER: 'bad',
  WARNING: 'warn',
  OK: 'ok',
};
const ORDER = ['BLOCKER', 'WARNING', 'OK'] as const;

/** Where a check is put right. A code without a place has nothing to open. */
function placeOf({ code, params }: DeclarationCheck, period: string): string | null {
  switch (code) {
    case 'UNINVOICED_DELIVERIES':
      return '/sales/deliveries';
    case 'CASHBOX_NOT_CLOSED':
      return '/treasury/closings';
    case 'SUPPLIER_IDENTITY_MISSING':
      return '/purchases/suppliers';
    case 'PURCHASES_NOT_ENTERED':
      return '/purchases/invoices';
    case 'VAN_NOT_SYNCED':
      return '/tours/reconciliations';
    case 'CASH_OVER_LIMIT':
    case 'EXPIRED_DEDUCTION':
      return `/fiscal/g50/${period}/REFUSED`;
    case 'PREVIOUS_MONTH_NOT_FILED':
      return params['month'] ? `/fiscal/g50/${params['month']}` : null;
    case 'G50_NOT_FILED':
      return `/fiscal/g50/${period}`;
    case 'PRORATA_MISSING':
      return '/fiscal/rates';
    case 'CHAIN_BROKEN':
    case 'CHAIN_NOT_VERIFIED':
      return '/fiscal/integrity';
    case 'NEVER_VERIFIED':
    case 'VERIFICATION_STALE':
    case 'VERIFICATION_INVALID':
      return '/clients/verifications';
    default:
      return null;
  }
}

export const isBlocking = (checks: readonly DeclarationCheck[]) =>
  checks.some((check) => check.severity === 'BLOCKER');

export function DeclarationChecks({
  checks,
  period,
  onShow,
}: {
  checks: readonly DeclarationCheck[];
  /** `2026-12`, or `2026` for a year. */
  period: string;
  /** Shows the lines behind a check that has no page of its own. */
  onShow?: ((check: DeclarationCheck) => (() => void) | null) | undefined;
}) {
  const t = useT();
  const shown = (check: DeclarationCheck): Check => {
    const params: Record<string, string | number> = { count: check.count };
    for (const [name, value] of Object.entries(check.params)) {
      params[name] = /^-?\d+\.\d+$/.test(value)
        ? formatAmount(value)
        : /^\d{4}-\d{2}$/.test(value)
          ? monthName(value, t.locale)
          : name === 'at'
            ? formatInstant(value)
            : value;
    }
    const hint = `check.${check.code}.hint`;
    const place = placeOf(check, period);
    const show = onShow?.(check);
    return {
      key: check.code,
      tone: TONES[check.severity],
      toneLabel: t(`severity.${check.severity}`),
      text: t.fromServer(`check.${check.code}`, params),
      hint: t.has(hint) ? t.fromServer(hint, params) : null,
      action: place ? (
        <GoLink href={place}>{t('check.open')}</GoLink>
      ) : show ? (
        <button
          type="button"
          className="font-medium text-carbon underline underline-offset-3"
          onClick={show}
        >
          {t('check.show')}
        </button>
      ) : undefined,
    };
  };
  return (
    <CheckList
      checks={checks
        .toSorted((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity))
        .map(shown)}
    />
  );
}
