import { AppError } from '../../../platform/kernel/index.js';
import { roundMoney, sum, toAmount, ZERO, type Decimal } from './amounts.js';
import { needsPartner } from './chart.js';
import type { Component, PostingPlan, TreasuryAccountRef } from './facts.js';
import { ruleId, RULES } from './rules.js';

export interface LedgerAccount {
  readonly id: string;
  readonly code: string;
  readonly nameFr: string;
  readonly nameAr: string | null;
  readonly isPostable: boolean;
  readonly archivedAt: Date | null;
}
export interface ActiveRule {
  readonly debit: LedgerAccount;
  readonly credit: LedgerAccount;
}
export interface NewLine {
  readonly account: LedgerAccount;
  readonly partnerId: string | null;
  readonly debit: Decimal;
  readonly credit: Decimal;
  readonly dueDate: string | null;
}

/** Refuses headings, archived accounts, and accounts 40 and 41 without a third party. */
export function assertUsable(account: LedgerAccount, partnerId: string | null): void {
  const params = { code: account.code };
  if (!account.isPostable || account.archivedAt) {
    throw new AppError('accounting.account_not_usable', { params });
  }
  if (needsPartner(account.code) && !partnerId) {
    throw new AppError('accounting.partner_required', { params });
  }
}

/**
 * Turns the parts of an operation into the lines of one entry. Every part is balanced on its
 * own, so the entry is balanced whatever accounts the company chose, and rounded on its own, so
 * rounding never unbalances it.
 */
export function buildLines(
  source: string,
  plan: PostingPlan,
  book: {
    readonly rules: ReadonlyMap<string, ActiveRule>;
    readonly byCode: ReadonlyMap<string, LedgerAccount>;
    readonly treasury: (ref: TreasuryAccountRef) => LedgerAccount;
  },
): NewLine[] {
  const totals = new Map<
    string,
    { account: LedgerAccount; partnerId: string | null; net: Decimal }
  >();
  const add = (account: LedgerAccount, amount: Decimal) => {
    const partnerId = needsPartner(account.code) ? (plan.partner?.id ?? null) : null;
    assertUsable(account, partnerId);
    const key = `${account.id}:${partnerId}`;
    const net = totals.get(key)?.net ?? ZERO;
    totals.set(key, { account, partnerId, net: net.plus(amount) });
  };
  for (const component of plan.components) {
    const [debit, credit] = sides(source, component, book);
    // Stock is worth its average cost, which has four decimals. Books are kept in centimes.
    const amount = roundMoney(component.amount);
    add(debit, amount);
    add(credit, amount.negated());
  }
  return [...totals.values()]
    .filter(({ net }) => !net.isZero())
    .map(({ account, partnerId, net }) => ({
      account,
      partnerId,
      debit: net.gt(0) ? net : ZERO,
      credit: net.lt(0) ? net.negated() : ZERO,
      dueDate: partnerId ? plan.dueDate : null,
    }))
    .sort(
      (a, b) =>
        Number(a.debit.isZero()) - Number(b.debit.isZero()) ||
        (a.account.code < b.account.code ? -1 : 1),
    );
}

function sides(
  source: string,
  { key, treasury, accountCode }: Component,
  book: Parameters<typeof buildLines>[2],
): [LedgerAccount, LedgerAccount] {
  const id = ruleId(source, key);
  const rule = book.rules.get(id);
  if (!rule) throw new AppError('accounting.rule_missing', { params: { eventKey: id } });
  const variable = RULES.get(id)?.variable;
  let { debit, credit } = rule;
  if (treasury && variable) {
    if (variable === 'DEBIT') debit = book.treasury(treasury);
    else credit = book.treasury(treasury);
  }
  if (accountCode) {
    const account = book.byCode.get(accountCode);
    if (!account) {
      throw new AppError('accounting.account_not_usable', { params: { code: accountCode } });
    }
    // The money side is taken: the named account is the other one.
    if ((variable === 'DEBIT') === !treasury) debit = account;
    else credit = account;
  }
  return [debit, credit];
}

export function assertBalanced(
  lines: readonly { readonly debit: Decimal; readonly credit: Decimal }[],
): void {
  const debit = sum(lines.map((l) => l.debit));
  const credit = sum(lines.map((l) => l.credit));
  if (!debit.eq(credit) || debit.isZero()) {
    throw new AppError('accounting.unbalanced', {
      params: { debit: toAmount(debit), credit: toAmount(credit) },
    });
  }
}
