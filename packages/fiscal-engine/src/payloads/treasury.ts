import type { CanonicalValue } from '../canonical.js';
import { toAmount, type Amount } from '../decimal.js';

/** Which legal rates applied. Null where none did, for example a transfer between accounts. */
export interface RulesetStamp {
  readonly code: string;
  readonly version: number;
  readonly contentSha256: string;
}
const rulesetOf = (r: RulesetStamp | null): CanonicalValue =>
  r && { code: r.code, version: String(r.version), content_sha256: r.contentSha256 };

export interface TreasuryTransactionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  /** The code never changes. The name may, so it is left out. */
  readonly account: { readonly id: string; readonly code: string };
  readonly kind: string;
  readonly direction: 'IN' | 'OUT';
  readonly method: string;
  /** What really moved, stamp duty included. */
  readonly amount: Amount;
  /**
   * Null only for a check that a van device put in the portfolio: the device cannot know the
   * balance of an account that others write to.
   */
  readonly balanceAfter: Amount | null;
  /** Cash day, `YYYY-MM-DD`. */
  readonly transactionDate: string;
  /** UTC with milliseconds. */
  readonly occurredAt: string;
  readonly reference: string | null;
  readonly label: string;
  readonly payment: {
    readonly id: string;
    readonly number: string;
    readonly date: string;
    readonly partnerId: string | null;
    readonly expenseId: string | null;
    readonly groupId: string | null;
    readonly refundOfId: string | null;
    /** Without stamp duty. */
    readonly amount: Amount;
    readonly stampBase: Amount;
    readonly stampTranches: number;
    readonly stampRate: Amount;
    readonly stampDutyBeforeCap: Amount;
    readonly stampDuty: Amount;
    readonly stampCredit: Amount;
    readonly cashLimitReason: string | null;
  } | null;
  /** Matches written together with this movement. Later ones are not part of it. */
  readonly allocations: readonly {
    readonly entryId: string;
    readonly reference: string | null;
    readonly amount: Amount;
  }[];
  readonly instrument: {
    readonly id: string;
    readonly kind: string;
    readonly number: string;
    readonly bankName: string;
    readonly dueDate: string;
  } | null;
  readonly stampDuty: Amount;
  readonly transferGroupId: string | null;
  readonly reversesId: string | null;
  readonly ruleset: RulesetStamp | null;
  readonly userId: string | null;
}

/** `treasury_transaction.v1` of fiscal-dz.md, section 3. A changed layout needs a `v2`. */
export function treasuryTransactionPayload(t: TreasuryTransactionRecord): CanonicalValue {
  return {
    schema: 'treasury_transaction.v1',
    id: t.id,
    tenant_id: t.tenantId,
    dossier_id: t.dossierId,
    account: { id: t.account.id, code: t.account.code },
    kind: t.kind,
    direction: t.direction,
    method: t.method,
    amount: toAmount(t.amount),
    balance_after: t.balanceAfter === null ? null : toAmount(t.balanceAfter),
    transaction_date: t.transactionDate,
    occurred_at: t.occurredAt,
    reference: t.reference,
    label: t.label,
    payment: t.payment && {
      id: t.payment.id,
      number: t.payment.number,
      date: t.payment.date,
      partner_id: t.payment.partnerId,
      expense_id: t.payment.expenseId,
      group_id: t.payment.groupId,
      refund_of_id: t.payment.refundOfId,
      amount: toAmount(t.payment.amount),
      stamp: {
        base: toAmount(t.payment.stampBase),
        tranches: String(t.payment.stampTranches),
        rate: toAmount(t.payment.stampRate),
        duty_before_cap: toAmount(t.payment.stampDutyBeforeCap),
        duty: toAmount(t.payment.stampDuty),
        credited_to_client: toAmount(t.payment.stampCredit),
      },
      cash_limit_reason: t.payment.cashLimitReason,
    },
    allocations: [...t.allocations]
      .sort((a, b) => (a.entryId < b.entryId ? -1 : 1))
      .map((a) => ({
        entry_id: a.entryId,
        reference: a.reference,
        amount: toAmount(a.amount),
      })),
    instrument: t.instrument && {
      id: t.instrument.id,
      kind: t.instrument.kind,
      number: t.instrument.number,
      bank_name: t.instrument.bankName,
      due_date: t.instrument.dueDate,
    },
    stamp_duty: toAmount(t.stampDuty),
    transfer_group_id: t.transferGroupId,
    reverses_id: t.reversesId,
    ruleset: rulesetOf(t.ruleset),
    user_id: t.userId,
  };
}

export interface DailyClosingRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  readonly nodeId: string;
  readonly account: { readonly id: string; readonly code: string };
  /** Plain digits. */
  readonly zNumber: string;
  readonly businessDate: string;
  readonly coversFrom: string;
  readonly openingBalance: Amount;
  readonly totalIn: Amount;
  readonly totalOut: Amount;
  readonly expectedBalance: Amount;
  readonly countedBalance: Amount;
  readonly difference: Amount;
  readonly differenceReason: string | null;
  /** Notes and coins counted, by face value. */
  readonly denominations: Readonly<Record<string, number>> | null;
  readonly salesCount: number;
  readonly avoirCount: number;
  readonly salesHt: Amount;
  readonly salesTtc: Amount;
  readonly avoirTtc: Amount;
  readonly totalTva: Amount;
  readonly totalStampDuty: Amount;
  readonly cumulativeSalesTtc: Amount;
  readonly firstSequenceNo: string | null;
  readonly lastSequenceNo: string | null;
  readonly lines: readonly {
    readonly kind: string;
    readonly key: string;
    readonly count: number;
    readonly in: Amount;
    readonly out: Amount;
    readonly tvaBase: Amount;
    readonly tvaAmount: Amount;
    readonly firstNumber: string | null;
    readonly lastNumber: string | null;
  }[];
  readonly closedById: string;
  readonly closedAt: string;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `daily_closing.v1` of fiscal-dz.md, section 8. */
export function dailyClosingPayload(c: DailyClosingRecord): CanonicalValue {
  return {
    schema: 'daily_closing.v1',
    id: c.id,
    tenant_id: c.tenantId,
    dossier_id: c.dossierId,
    node_id: c.nodeId,
    account: { id: c.account.id, code: c.account.code },
    z_number: c.zNumber,
    business_date: c.businessDate,
    covers_from: c.coversFrom,
    opening_balance: toAmount(c.openingBalance),
    total_in: toAmount(c.totalIn),
    total_out: toAmount(c.totalOut),
    expected_balance: toAmount(c.expectedBalance),
    counted_balance: toAmount(c.countedBalance),
    difference: toAmount(c.difference),
    difference_reason: c.differenceReason,
    denominations:
      c.denominations &&
      Object.fromEntries(Object.entries(c.denominations).map(([k, n]) => [k, String(n)])),
    sales: {
      invoices: String(c.salesCount),
      avoirs: String(c.avoirCount),
      ht: toAmount(c.salesHt),
      ttc: toAmount(c.salesTtc),
      avoir_ttc: toAmount(c.avoirTtc),
      tva: toAmount(c.totalTva),
    },
    stamp_duty: toAmount(c.totalStampDuty),
    cumulative_sales_ttc: toAmount(c.cumulativeSalesTtc),
    first_sequence_no: c.firstSequenceNo,
    last_sequence_no: c.lastSequenceNo,
    lines: [...c.lines]
      .sort((a, b) => byText(a.kind, b.kind) || byText(a.key, b.key))
      .map((l) => ({
        kind: l.kind,
        key: l.key,
        count: String(l.count),
        in: toAmount(l.in),
        out: toAmount(l.out),
        tva_base: toAmount(l.tvaBase),
        tva_amount: toAmount(l.tvaAmount),
        first_number: l.firstNumber,
        last_number: l.lastNumber,
      })),
    closed_by_id: c.closedById,
    closed_at: c.closedAt,
  };
}
