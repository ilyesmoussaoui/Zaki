import { ALERT_RULES, isOpen, type AlertCode, type EntitlementSnapshot } from '@zaki/contracts';
import type { TenantTx } from '../../../../platform/database/index.js';
import { fiscalDateOf } from '../../../../platform/kernel/index.js';
import type { OwnerDeps } from '../ports.js';
import { insertAlert, rulesOf, type NewAlert, type Rule } from '../repository/alerts.js';
import type { Company } from '../repository/figures.js';

/** A company whose owner is to be told, and what it is told about. */
export interface Watch {
  readonly tx: TenantTx;
  readonly company: Company;
  readonly entitlements: EntitlementSnapshot;
  readonly now: Date;
  readonly today: string;
  /** The rule, when it is on and its module is open. */
  rule(code: AlertCode): Rule | null;
  /** False when it was told before, or nobody wants to know. */
  tell(alert: NewAlert): Promise<boolean>;
}

/** Null while the module is off: what happens then is never told, not even later. */
export async function watching(
  deps: OwnerDeps,
  tx: TenantTx,
  company: Company,
): Promise<Watch | null> {
  const now = deps.clock();
  const entitlements = await deps.snapshots.current(company.tenantId, now);
  if (!isOpen({ module: 'owner_alerts' }, entitlements)) return null;
  const rules = await rulesOf(tx, company, now);
  const rule = (code: AlertCode) =>
    isOpen(ALERT_RULES[code].gate, entitlements)
      ? (rules.find((r) => r.code === code && r.isActive) ?? null)
      : null;
  return {
    ...{ tx, company, entitlements, now, rule },
    today: fiscalDateOf(now),
    async tell(alert) {
      const wanted = rule(alert.facts.code);
      return wanted !== null && insertAlert(tx, company, wanted, alert, now);
    },
  };
}
