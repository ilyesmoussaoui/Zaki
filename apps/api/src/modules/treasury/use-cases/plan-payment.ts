import type { api } from '@zaki/contracts';
import {
  checkSupplierCash,
  D,
  splitCash,
  stampDutyFor,
  sum,
  toAmount,
  ZERO,
  type Decimal,
  type LegalRuleset,
  type StampDuty,
} from '@zaki/fiscal-engine';
import type { z } from 'zod';
import type { $Enums, TenantTx } from '../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../platform/kernel/index.js';
import type { OpenItem, PartnerIdentity } from '../../partners/index.js';
import { settleInOrder, shareBetweenParts, type Share } from '../domain/allocation.js';
import { fiscalInput, invalidField } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import {
  getAccount,
  isCashbox,
  portfolioAccount,
  type AccountRow,
} from '../repository/accounts.js';
import { toDbDate } from '../repository/convert.js';
import type { NewInstrument } from './create-payment.js';

type ReceiptInput = z.output<typeof api.payments.quoteReceipt.body>;
export type ReceiptPart = ReceiptInput['parts'][number];
/** `only`: the document being paid at the counter. The rest stays as an advance. */
export type AllocationChoice = ReceiptInput['allocate'] | { readonly only: string };
export type Quote = z.input<typeof api.payments.quoteReceipt.response>;

export interface PlannedPart {
  readonly mode: api.PaymentMethod;
  readonly amount: Decimal;
  readonly stamp: StampDuty | null;
  readonly change: Decimal;
  readonly reference: string | null;
  readonly accountId: string | undefined;
  readonly instrument: NewInstrument | null;
}

const METHODS = ['CASH', 'CHECK', 'DRAFT', 'BANK_TRANSFER', 'CARD', 'CASH_BANK_DEPOSIT'] as const;
/** A method read from text, for example from a record that a van hashed. */
export function paymentMode(value: string): api.PaymentMethod {
  const mode = METHODS.find((m) => m === value);
  if (!mode) throw invalidField('mode', 'unknown');
  return mode;
}

export const partnerFor = async (
  deps: TreasuryDeps,
  tx: TenantTx,
  partnerId: string,
  side: $Enums.LedgerSide,
): Promise<PartnerIdentity> => {
  const partner = await deps.partners.identity(tx, partnerId);
  if (side === 'CUSTOMER' ? !partner.isCustomer : !partner.isSupplier) {
    throw invalidField('partnerId', side === 'CUSTOMER' ? 'not_a_client' : 'not_a_supplier');
  }
  return partner;
};

export function requireReference(
  ruleset: LegalRuleset,
  mode: string,
  reference: string | null,
  path: string,
): void {
  const needed = ruleset.paymentModes.find((m) => m.mode === mode)?.requiresReference;
  if (needed && !reference) throw invalidField(path, 'reference_required');
}

/** Amount, duty and change of each part. Money received in cash bears the duty, money paid does not. */
export function planParts(
  ruleset: LegalRuleset,
  direction: $Enums.TreasuryDirection,
  parts: readonly ReceiptPart[],
): PlannedPart[] {
  return parts.map((part, index) => {
    const at = `parts.${index}`;
    if ((part.amount === undefined) === (part.tendered === undefined)) {
      throw invalidField(`${at}.amount`, 'amount_or_tendered');
    }
    if (part.tendered !== undefined && part.mode !== 'CASH') {
      throw invalidField(`${at}.tendered`, 'cash_only');
    }
    const { instrument } = part;
    const isPaper = part.mode === 'CHECK' || part.mode === 'DRAFT';
    if (instrument && !isPaper) throw invalidField(`${at}.instrument`, 'check_or_draft_only');
    if (instrument && instrument.dueDate < instrument.issuedOn) {
      throw invalidField(`${at}.instrument.dueDate`, 'before_issue');
    }
    const split = fiscalInput(`${at}.amount`, () => {
      if (part.tendered !== undefined) {
        const { credited, stamp, change } = splitCash(ruleset, part.tendered);
        return { amount: credited, stamp, change };
      }
      const amount = D(part.amount ?? '0');
      const stamp = direction === 'IN' ? stampDutyFor(ruleset, part.mode, amount) : null;
      return { amount, stamp, change: ZERO };
    });
    if (split.amount.lte(0)) throw invalidField(`${at}.tendered`, 'too_small');
    requireReference(ruleset, part.mode, part.reference ?? null, `${at}.reference`);
    return {
      mode: part.mode,
      ...split,
      reference: part.reference ?? null,
      accountId: part.accountId,
      instrument: instrument
        ? {
            number: part.reference ?? '',
            bankName: instrument.bankName,
            drawerName: instrument.drawerName ?? null,
            drawerRib: instrument.drawerRib ?? null,
            issuedOn: instrument.issuedOn,
            dueDate: instrument.dueDate,
            scanFileId: instrument.scanFileId ?? null,
          }
        : null,
    };
  });
}

/** Cash goes to a cashbox, everything else to a bank, and a received check to the portfolio. */
export async function accountOf(
  tx: TenantTx,
  c: { readonly tenantId: string; readonly dossierId: string },
  direction: $Enums.TreasuryDirection,
  part: Pick<PlannedPart, 'mode' | 'accountId' | 'instrument'>,
  path = 'accountId',
): Promise<AccountRow> {
  if (part.instrument && direction === 'IN') return portfolioAccount(tx, c);
  if (!part.accountId) throw invalidField(path, 'required');
  const account = await getAccount(tx, c, part.accountId);
  const fits =
    part.mode === 'CASH' ? isCashbox(account) : account.kind === 'BANK' || account.kind === 'CCP';
  if (!fits) throw invalidField(path, part.mode === 'CASH' ? 'cashbox_required' : 'bank_required');
  return account;
}

/** Who gets how much. Refuses more than is owed or than was paid. */
export function planShares(
  amount: Decimal,
  debts: readonly OpenItem[],
  choice: AllocationChoice,
): Share[] {
  if (choice === 'NONE') return [];
  if (choice === 'OLDEST_FIRST' || 'only' in choice) {
    const wanted = choice === 'OLDEST_FIRST' ? null : choice.only;
    return settleInOrder(
      amount,
      debts
        .filter((d) => wanted === null || d.entryId === wanted)
        .map((d) => ({ entryId: d.entryId, left: D(d.remaining) })),
    );
  }
  if (new Set(choice.map((c) => c.entryId)).size !== choice.length) {
    throw invalidField('allocate', 'duplicate');
  }
  const shares = choice.map((c, index) => {
    const debt = debts.find((d) => d.entryId === c.entryId);
    if (!debt) throw invalidField(`allocate.${index}.entryId`, 'not_open');
    if (D(c.amount).gt(debt.remaining)) {
      throw new AppError('treasury.over_allocated', {
        params: { reference: debt.reference, left: toAmount(debt.remaining) },
      });
    }
    return { entryId: c.entryId, amount: D(c.amount) };
  });
  const asked = sum(shares.map((s) => s.amount));
  if (asked.gt(amount)) {
    throw new AppError('treasury.over_allocated', {
      params: { reference: null, left: toAmount(amount) },
    });
  }
  return shares;
}

export const debtsOf = async (
  deps: TreasuryDeps,
  tx: TenantTx,
  ctx: DossierContext,
  partnerId: string,
  side: $Enums.LedgerSide,
): Promise<OpenItem[]> =>
  (await deps.partners.ledger.openItems(tx, ctx, { partnerId, side })).filter((i) =>
    D(i.remaining).gt(0),
  );

/** Supplier invoices above the legal limit that this money would pay in cash. */
export function invoicesOverCashLimit(
  ruleset: LegalRuleset,
  debts: readonly OpenItem[],
  /** What the cash parts settle. The rest of the invoice may be paid by check. */
  paidInCash: readonly Share[],
) {
  return debts.flatMap((debt) => {
    if (!debt.purchaseDocumentId || !paidInCash.some((s) => s.entryId === debt.entryId)) return [];
    const check = checkSupplierCash(ruleset, { ttc: D(debt.amount), tva: '0', modes: ['CASH'] });
    return check.overLimit
      ? [
          {
            code: 'CASH_OVER_LIMIT' as const,
            documentId: debt.purchaseDocumentId,
            reference: debt.reference,
            documentTotal: toAmount(debt.amount),
            limit: toAmount(check.limit),
          },
        ]
      : [];
  });
}

export interface Plan {
  readonly partner: PartnerIdentity;
  readonly ruleset: LegalRuleset;
  readonly parts: readonly PlannedPart[];
  /** What each part settles, in the order of the parts. */
  readonly byPart: readonly (readonly Share[])[];
  readonly settledPurchases: string[];
  readonly overLimit: ReturnType<typeof invoicesOverCashLimit>;
  readonly quote: Quote;
}

/** Everything a payment will do, computed the same way for the quote and for the real thing. */
export async function planPayment(
  deps: TreasuryDeps,
  tx: TenantTx,
  ctx: DossierContext,
  request: {
    readonly side: $Enums.LedgerSide;
    readonly partnerId: string;
    readonly parts: readonly ReceiptPart[];
    readonly allocate: AllocationChoice;
  },
): Promise<Plan> {
  const { side } = request;
  const partner = await partnerFor(deps, tx, request.partnerId, side);
  const ruleset = await deps.fiscalDz.rulesetOn(tx, ctx.fiscalDate);
  const parts = planParts(ruleset, side === 'CUSTOMER' ? 'IN' : 'OUT', request.parts);
  const amount = sum(parts.map((p) => p.amount));
  const debts = await debtsOf(deps, tx, ctx, partner.id, side);
  const shares = planShares(amount, debts, request.allocate);
  const byPart = shareBetweenParts(
    parts.map((p) => p.amount),
    shares,
  );
  const overLimit =
    side === 'SUPPLIER'
      ? invoicesOverCashLimit(
          ruleset,
          debts,
          byPart.filter((_, index) => parts[index]?.mode === 'CASH').flat(),
        )
      : [];
  const stampDuty = sum(parts.map((p) => p.stamp?.duty ?? ZERO));
  return {
    partner,
    ruleset,
    parts,
    byPart,
    settledPurchases: debts.flatMap((d) =>
      d.purchaseDocumentId && shares.some((s) => s.entryId === d.entryId)
        ? [d.purchaseDocumentId]
        : [],
    ),
    overLimit,
    quote: {
      parts: parts.map((p) => {
        const duty = p.stamp?.duty ?? ZERO;
        return {
          mode: p.mode,
          amount: toAmount(p.amount),
          stampDuty: toAmount(duty),
          total: toAmount(p.amount.plus(duty)),
          change: toAmount(p.change),
        };
      }),
      amount: toAmount(amount),
      stampDuty: toAmount(stampDuty),
      total: toAmount(amount.plus(stampDuty)),
      allocations: shares.map((s) => ({ entryId: s.entryId, amount: toAmount(s.amount) })),
      unallocated: toAmount(amount.minus(sum(shares.map((s) => s.amount)))),
      warnings: [
        ...(side === 'CUSTOMER' ? await clientWarnings(tx, ctx, partner.id, parts) : []),
        ...overLimit,
      ],
    },
  };
}

async function clientWarnings(
  tx: TenantTx,
  ctx: DossierContext,
  partnerId: string,
  parts: readonly PlannedPart[],
): Promise<Quote['warnings']> {
  const warnings: Quote['warnings'] = [];
  if (parts.some((p) => p.mode === 'CASH')) {
    const earlier = await tx.payment.findMany({
      where: {
        dossierId: ctx.dossierId,
        partnerId,
        direction: 'IN',
        mode: 'CASH',
        paymentDate: toDbDate(ctx.fiscalDate),
        treasuryTransactions: { none: { kind: 'REVERSAL' } },
      },
      select: { amount: true },
    });
    const cash = [
      ...earlier.map((p) => p.amount.toFixed()),
      ...parts.filter((p) => p.mode === 'CASH').map((p) => p.amount),
    ];
    if (cash.length > 1) {
      const amount = toAmount(sum(cash));
      warnings.push({ code: 'SEVERAL_CASH_RECEIPTS_TODAY', count: cash.length, amount });
    }
  }
  const bounced = await tx.paymentInstrument.count({
    where: { dossierId: ctx.dossierId, partnerId, direction: 'RECEIVED', status: 'IMPAYE' },
  });
  if (bounced > 0) warnings.push({ code: 'BOUNCED_CHECK_CLIENT' });
  return warnings;
}
