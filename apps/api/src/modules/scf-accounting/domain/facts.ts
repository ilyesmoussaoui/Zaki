import type { EventPayload, EventType } from '@zaki/contracts';
import { AppError } from '../../../platform/kernel/index.js';
import { D, sum, toAmount, type Decimal } from './amounts.js';
import type { JournalCode, PostingSource } from './rules.js';

/** One balanced pair. A negative amount swaps debit and credit. */
export interface Component {
  readonly key: string;
  readonly amount: Decimal;
  /** The cashbox or bank account that takes the variable side of the rule. */
  readonly treasury?: TreasuryAccountRef;
  /** The account named by the expense or the pay item. Takes the side that is left. */
  readonly accountCode?: string | null;
}
export interface TreasuryAccountRef {
  readonly id: string;
  readonly kind: string;
  readonly code: string;
  readonly name: string;
}
export interface PostingPlan {
  readonly journal: JournalCode;
  readonly partner: { readonly id: string; readonly name: string } | null;
  readonly dueDate: string | null;
  readonly components: readonly Component[];
}

const EVENT_SOURCES = {
  'sales.document.validated.v1': 'SALES_DOCUMENT',
  'purchasing.document.validated.v1': 'PURCHASE_DOCUMENT',
  'import.exchange.settled.v1': 'PURCHASE_DOCUMENT',
  'inventory.operation.validated.v1': 'STOCK_OPERATION',
  'inventory.deposit.recorded.v1': 'STOCK_OPERATION',
  'treasury.transaction.recorded.v1': 'TREASURY_TRANSACTION',
  'payroll.run.validated.v1': 'PAYROLL_RUN',
  'fiscal.g50.filed.v1': 'TAX_FILING',
} as const satisfies Partial<Record<EventType, PostingSource>>;
export type PostedEvent = keyof typeof EVENT_SOURCES;
export const POSTED_EVENTS = Object.keys(EVENT_SOURCES) as PostedEvent[];
export const isPostedEvent = (type: string): type is PostedEvent => type in EVENT_SOURCES;
export const sourceOf = (type: PostedEvent): PostingSource => EVENT_SOURCES[type];

/** A gap here is an error in the document, not in the rules, so no account can absorb it. */
function mustAddUp(parts: readonly (string | Decimal)[], total: string): void {
  const expected = sum(parts);
  if (!expected.eq(D(total))) {
    throw new AppError('accounting.source_unbalanced', {
      params: { total: toAmount(total), expected: toAmount(expected) },
    });
  }
}
const part = (
  key: string,
  amount: string | Decimal,
  target: Pick<Component, 'treasury' | 'accountCode'> = {},
): Component => ({ key, amount: D(amount), ...target });
const inverse = (components: readonly Component[]): Component[] =>
  components.map((c) => ({ ...c, amount: c.amount.negated() }));

function sale(e: EventPayload<'sales.document.validated.v1'>): PostingPlan {
  mustAddUp([e.goodsHt, e.servicesHt, e.tva, e.packagingDeposit], e.ttc);
  const avoir = e.documentType === 'AVOIR';
  const rest = [part('TVA', e.tva), part('PACKAGING', e.packagingDeposit)];
  // A discount granted after the invoice is shown apart from the sales (709).
  const components =
    avoir && e.avoirReason === 'DISCOUNT'
      ? [part('DISCOUNT', sum([e.goodsHt, e.servicesHt])), ...inverse(rest)]
      : [part('GOODS', e.goodsHt), part('SERVICES', e.servicesHt), ...rest].map((c) =>
          avoir ? { ...c, amount: c.amount.negated() } : c,
        );
  return {
    journal: 'VTE',
    partner: { id: e.partnerId, name: e.partnerName },
    dueDate: e.dueDate,
    components,
  };
}

function purchase(e: EventPayload<'purchasing.document.validated.v1'>): PostingPlan {
  const charges = e.charges.map((c) => c.ht);
  mustAddUp(
    [
      e.goodsHt,
      ...charges,
      e.tvaDeductible,
      e.tvaCapitalGoods,
      e.tvaNonDeductible,
      e.stampDuty,
      e.packagingDeposit,
    ],
    e.ttc,
  );
  const components = [
    part('GOODS', e.goodsHt),
    ...e.charges.map((c) => part('CHARGE', c.ht, { accountCode: c.accountCode })),
    part('TVA', e.tvaDeductible),
    part('TVA_CAPITAL_GOODS', e.tvaCapitalGoods),
    part('TVA_NOT_DEDUCTIBLE', e.tvaNonDeductible),
    part('STAMP', e.stampDuty),
    part('PACKAGING', e.packagingDeposit),
  ];
  return {
    journal: 'ACH',
    partner: { id: e.partnerId, name: e.partnerName },
    dueDate: e.dueDate,
    components: e.documentType === 'AVOIR_FOURNISSEUR' ? inverse(components) : components,
  };
}

/** The bank's rate moved what we owe a foreign supplier: more is a loss, less is a gain. */
function exchange(e: EventPayload<'import.exchange.settled.v1'>): PostingPlan {
  const amount = D(e.amount);
  return {
    journal: 'ACH',
    partner: { id: e.partnerId, name: e.partnerName },
    dueDate: null,
    components: [
      amount.lt(0) ? part('EXCHANGE_GAIN', amount.negated()) : part('EXCHANGE_LOSS', amount),
    ],
  };
}

/** Stock moved between depots and vans stays in account 30. */
function stock(e: EventPayload<'inventory.operation.validated.v1'>): PostingPlan {
  const undo = e.operationType === 'REVERSAL';
  // What the operation did in the first place, so its reversal uses the same accounts.
  const value = undo ? D(e.value).negated() : D(e.value);
  const sold = undo ? D(e.soldValue).negated() : D(e.soldValue);
  // A van moves goods first and learns their cost afterwards: the cost follows the movement.
  const type =
    e.operationType === 'COST_ASSIGNMENT' ? (e.valuedType ?? 'SALE_ISSUE') : e.operationType;
  const components = ((): Component[] => {
    switch (undo ? e.reversedType : type) {
      case 'PURCHASE_RECEIPT':
      case 'PURCHASE_RETURN':
        return [part('RECEIPT', value)];
      case 'SALE_ISSUE':
      case 'SALE_RETURN':
        return [part('ISSUE', value.negated())];
      case 'LOSS':
        return [part('SHORTAGE', value.negated())];
      case 'ADJUSTMENT':
      case 'INVENTORY_COUNT':
        return [value.lt(0) ? part('SHORTAGE', value.negated()) : part('SURPLUS', value)];
      case 'OPENING':
        return [part('OPENING', value)];
      case 'COST_REVALUATION':
        return [part('REVALUATION', value), part('REVALUATION_SOLD', sold)];
      default:
        return [];
    }
  })();
  return {
    journal: 'STK',
    partner: null,
    dueDate: null,
    components: undo ? inverse(components) : components,
  };
}

/**
 * Crates given back outside a document cancel their deposit in the partner's account. Lost
 * ones leave that account alone: the deposit we hold is earned, the one we paid is a cost.
 * An adjustment counts crates only, and the accountant's opening entry has its money.
 */
function deposit(e: EventPayload<'inventory.deposit.recorded.v1'>): PostingPlan {
  const isClient = e.side === 'CUSTOMER';
  const isLoss = (e.reversedFlow ?? e.flow) === 'LOSS_CHARGED';
  // `amount` falls when a client's crates are written off and rises for those of a supplier.
  const lost = isClient
    ? part('DEPOSIT_KEPT', D(e.amount).negated())
    : part('DEPOSIT_LOST', e.amount);
  return {
    journal: 'STK',
    partner: { id: e.partnerId, name: e.partnerName },
    dueDate: null,
    components: [
      part(isClient ? 'DEPOSIT_CLIENT' : 'DEPOSIT_SUPPLIER', e.accountAmount),
      ...(isLoss ? [lost] : []),
    ],
  };
}

const CASH_KINDS = new Set(['CASHBOX', 'VAN_CASHBOX']);

function treasury(e: EventPayload<'treasury.transaction.recorded.v1'>): PostingPlan {
  const undo = e.kind === 'REVERSAL';
  const kind = undo ? e.reversedKind : e.kind;
  const direction = undo ? (e.direction === 'IN' ? 'OUT' : 'IN') : e.direction;
  const amount = D(e.amount);
  /** `natural` is the direction the rule describes. Money going the other way swaps it. */
  const move = (natural: 'IN' | 'OUT', ...parts: readonly (readonly [string, Decimal])[]) =>
    parts.map(([key, value]) =>
      part(key, direction === natural ? value : value.negated(), { treasury: e.account }),
    );
  const components = ((): Component[] => {
    switch (kind) {
      case 'CUSTOMER_RECEIPT':
        return move(
          'IN',
          ['CUSTOMER_RECEIPT', amount.minus(D(e.stampDuty))],
          ['STAMP_RECEIVED', D(e.stampDuty)],
        );
      case 'CUSTOMER_REFUND':
        return move(
          'OUT',
          ['CUSTOMER_REFUND', amount.minus(D(e.stampCredit))],
          ['STAMP_GIVEN_BACK', D(e.stampCredit)],
        );
      case 'SUPPLIER_PAYMENT':
        return move('OUT', ['SUPPLIER_PAYMENT', amount]);
      case 'SUPPLIER_REFUND':
        return move('IN', ['SUPPLIER_REFUND', amount]);
      case 'EXPENSE': {
        if (!e.expense) return move('OUT', ['EXPENSE', amount]);
        const { accountCode, ht, tvaDeductible, tvaNonDeductible } = e.expense;
        mustAddUp([ht, tvaDeductible, tvaNonDeductible, e.stampDuty], e.amount);
        const parts = move(
          'OUT',
          ['EXPENSE', D(ht)],
          ['EXPENSE_TVA', D(tvaDeductible)],
          ['EXPENSE_TVA_NOT_DEDUCTIBLE', D(tvaNonDeductible)],
          ['EXPENSE_STAMP', D(e.stampDuty)],
        );
        return parts.map((p) => (p.key === 'EXPENSE' ? { ...p, accountCode } : p));
      }
      case 'INTERNAL_TRANSFER':
      case 'CHECK_DEPOSIT':
        return move('IN', ['TRANSFER', amount]);
      case 'CHECK_BOUNCED':
      case 'BANK_FEE':
      case 'PAYROLL':
      case 'TAX_PAYMENT':
        return move('OUT', [kind, amount]);
      case 'CASH_DIFFERENCE':
        return direction === 'IN'
          ? move('IN', ['CASH_SURPLUS', amount])
          : move('OUT', ['CASH_SHORTAGE', amount]);
      case 'OPENING':
        return move('IN', ['OPENING', amount]);
      default:
        return move('IN', ['OTHER', amount]);
    }
  })();
  return {
    journal: CASH_KINDS.has(e.account.kind) ? 'CAI' : 'BNQ',
    partner: e.partnerId ? { id: e.partnerId, name: e.partnerName ?? '' } : null,
    dueDate: null,
    components: undo ? inverse(components) : components,
  };
}

function payroll(e: EventPayload<'payroll.run.validated.v1'>): PostingPlan {
  const employee = e.contributions.map((c) => c.employee);
  mustAddUp([e.net, e.irg, e.otherDeductions, ...employee], e.gross);
  mustAddUp(
    e.earningsByAccount.map((line) => line.amount),
    e.gross,
  );
  return {
    journal: 'PAI',
    partner: null,
    dueDate: null,
    components: [
      ...e.earningsByAccount.map((line) =>
        part('GROSS', line.amount, { accountCode: line.accountCode }),
      ),
      ...e.contributions.map((c) => part(`EMPLOYEE_${c.fund}`, c.employee)),
      part('IRG', e.irg),
      part('OTHER_DEDUCTIONS', e.otherDeductions),
      ...e.contributions.map((c) => part(`EMPLOYER_${c.fund}`, c.employer)),
      ...e.otherChargesByAccount.map((line) =>
        part('OTHER_CHARGE', line.amount, { accountCode: line.accountCode }),
      ),
    ],
  };
}

/** Empties the tax accounts of the month into 4455, which then holds what is left to pay. */
function g50(e: EventPayload<'fiscal.g50.filed.v1'>): PostingPlan {
  mustAddUp(
    [
      e.tvaCollected,
      e.tvaRegularisation,
      D(e.tvaDeductible).negated(),
      D(e.creditBroughtForward).negated(),
      e.creditCarriedForward,
      e.stampDuty,
      e.irgSalaries,
      e.otherPayable,
    ],
    e.totalPayable,
  );
  return {
    journal: 'OD',
    partner: null,
    dueDate: null,
    components: [
      part('TVA_COLLECTED', e.tvaCollected),
      part('TVA_REGULARISATION', e.tvaRegularisation),
      part('TVA_DEDUCTIBLE', D(e.tvaDeductible).minus(D(e.tvaDeductibleCapitalGoods))),
      part('TVA_CAPITAL_GOODS', e.tvaDeductibleCapitalGoods),
      part('CREDIT_BROUGHT_FORWARD', e.creditBroughtForward),
      part('CREDIT_CARRIED_FORWARD', e.creditCarriedForward),
      part('STAMP', e.stampDuty),
      part('IRG', e.irgSalaries),
      part('OTHER', e.otherPayable),
    ],
  };
}

type Readers = { readonly [T in PostedEvent]: (payload: EventPayload<T>) => PostingPlan };
const READERS: Readers = {
  'sales.document.validated.v1': sale,
  'purchasing.document.validated.v1': purchase,
  'import.exchange.settled.v1': exchange,
  'inventory.operation.validated.v1': stock,
  'inventory.deposit.recorded.v1': deposit,
  'treasury.transaction.recorded.v1': treasury,
  'payroll.run.validated.v1': payroll,
  'fiscal.g50.filed.v1': g50,
};

/** What the operation means in accounts. Parts of zero are dropped. */
export function planOf<T extends PostedEvent>(type: T, payload: EventPayload<T>): PostingPlan {
  const plan = READERS[type](payload);
  return { ...plan, components: plan.components.filter((c) => !c.amount.isZero()) };
}
