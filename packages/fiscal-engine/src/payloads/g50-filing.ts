import { toAmount, type Amount } from '../decimal.js';

export interface G50FilingRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  /** `YYYY-MM` */
  readonly period: string;
  /** 0 for the first return, then 1, 2… for corrective ones. */
  readonly revision: number;
  readonly rectifiesId: string | null;
  readonly filedOn: string;
  readonly reference: string;
  /** In the order of the form. */
  readonly lines: readonly {
    readonly key: string;
    readonly officialCode: string | null;
    readonly rate: Amount | null;
    readonly base: Amount;
    readonly amount: Amount;
    readonly documents: number;
  }[];
  readonly totals: {
    readonly turnover: Amount;
    readonly turnoverExempt: Amount;
    readonly collected: Amount;
    readonly regularisation: Amount;
    readonly deductible: Amount;
    readonly deductibleLate: Amount;
    readonly creditBroughtForward: Amount;
    readonly creditCarriedForward: Amount;
    readonly tvaDue: Amount;
    readonly stampDuty: Amount;
    readonly irg: Amount;
    readonly other: Amount;
    readonly toPay: Amount;
  };
  readonly ruleset: {
    readonly code: string;
    readonly version: number;
    readonly contentSha256: string;
  };
  readonly userId: string | null;
}

/** `g50_filing.v1` of fiscal-dz.md, section 3. A changed layout needs a `v2`. */
export const g50FilingPayload = (f: G50FilingRecord) => ({
  schema: 'g50_filing.v1',
  id: f.id,
  tenant_id: f.tenantId,
  dossier_id: f.dossierId,
  period: f.period,
  revision: String(f.revision),
  rectifies_id: f.rectifiesId,
  filed_on: f.filedOn,
  reference: f.reference,
  lines: f.lines.map((l) => ({
    key: l.key,
    official_code: l.officialCode,
    rate: l.rate === null ? null : toAmount(l.rate),
    base_ht: toAmount(l.base),
    amount: toAmount(l.amount),
    documents: String(l.documents),
  })),
  totals: {
    turnover_ht: toAmount(f.totals.turnover),
    turnover_exempt: toAmount(f.totals.turnoverExempt),
    tva_collected: toAmount(f.totals.collected),
    tva_regularisation: toAmount(f.totals.regularisation),
    tva_deductible: toAmount(f.totals.deductible),
    tva_deductible_late: toAmount(f.totals.deductibleLate),
    credit_brought_forward: toAmount(f.totals.creditBroughtForward),
    credit_carried_forward: toAmount(f.totals.creditCarriedForward),
    tva_due: toAmount(f.totals.tvaDue),
    stamp_duty: toAmount(f.totals.stampDuty),
    irg_salaries: toAmount(f.totals.irg),
    other: toAmount(f.totals.other),
    total_payable: toAmount(f.totals.toPay),
  },
  ruleset: {
    code: f.ruleset.code,
    version: String(f.ruleset.version),
    content_sha256: f.ruleset.contentSha256,
  },
  user_id: f.userId,
});
