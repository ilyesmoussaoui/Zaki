import type { api } from '@zaki/contracts';
import { splitCash, stampDutyFor, type LegalRuleset } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { AppError } from '../../../platform/kernel/index.js';
import { invalidField } from '../domain/errors.js';
import { D, sum, text4, ZERO, type Money } from '../domain/money.js';
import type { PaymentPart } from '../ports.js';

type Input = NonNullable<z.output<typeof api.salesDocuments.validate.body>['payment']>;

export interface PlannedPayment {
  readonly parts: readonly PaymentPart[];
  /** Taken off the debt. */
  readonly settled: Money;
  /** The same without checks and drafts, which can still come back unpaid. */
  readonly certain: Money;
  readonly stampDuty: Money;
  /** What the cashier gives back on each part. */
  readonly changes: readonly Money[];
  readonly mode: PaymentPart['mode'] | 'MIXED';
  readonly reference: string | null;
}

interface Planned {
  readonly amount: PaymentPart['amount'];
  readonly settled: Money;
  readonly duty: Money;
  readonly change: Money;
}

function asDebt(rules: LegalRuleset, mode: PaymentPart['mode'], value: string | Money): Planned {
  const settled = D(value);
  const { duty } = stampDutyFor(rules, mode, settled);
  return { amount: { kind: 'DEBT', value: text4(settled) }, settled, duty, change: ZERO };
}

/** Cash in hand, duty included. When it is more than is owed, the client gets change. */
function asCash(rules: LegalRuleset, tendered: string, left: Money): Planned {
  const { credited, stamp, change } = splitCash(rules, tendered);
  if (credited.lte(left)) {
    const amount = { kind: 'TENDERED', value: text4(D(tendered)) } as const;
    return { amount, settled: credited, duty: stamp.duty, change };
  }
  const plan = asDebt(rules, 'CASH', left);
  return { ...plan, change: D(tendered).minus(left).minus(plan.duty) };
}

/**
 * What a payment made with F9 settles, and the stamp duty on its cash. The invoice prints
 * both, so they are known before treasury writes the receipts.
 */
export function planPayment(
  rules: LegalRuleset,
  input: Input,
  /** `prepaid` came with the BLs, so it is never collected again, whatever the screen asks. */
  { owed, prepaid }: { readonly owed: Money; readonly prepaid: Money },
): PlannedPayment {
  const due = owed.minus(prepaid);
  if (prepaid.gt(ZERO) && due.lte(ZERO)) throw new AppError('sales.already_paid');
  let left = due;
  const planned = input.parts.map((part, index) => {
    const path = `payment.parts.${index}`;
    if ((part.amount === undefined) === (part.tendered === undefined)) {
      throw invalidField(`${path}.amount`, 'amount_or_tendered');
    }
    if (part.tendered !== undefined && part.mode !== 'CASH') {
      throw invalidField(`${path}.tendered`, 'cash_only');
    }
    const plan =
      part.tendered === undefined
        ? asDebt(rules, part.mode, part.amount ?? '0')
        : asCash(rules, part.tendered, left);
    // Money above the total is an advance, and has its own receipt in treasury.
    if (plan.settled.gt(left)) {
      throw prepaid.gt(ZERO)
        ? new AppError('sales.already_paid')
        : invalidField(`${path}.amount`, 'exceeds_total');
    }
    left = left.minus(plan.settled);
    return { part, ...plan };
  });
  const [first] = planned;
  if (!first) throw invalidField('payment.parts', 'required');
  const isSingle = planned.length === 1;
  return {
    parts: planned.map(({ part, amount }): PaymentPart => {
      const { instrument } = part;
      return {
        mode: part.mode,
        accountId: part.accountId ?? null,
        amount,
        reference: part.reference ?? null,
        ...(instrument && {
          instrument: {
            number: part.reference ?? '',
            bankName: instrument.bankName,
            drawerName: instrument.drawerName ?? null,
            drawerRib: instrument.drawerRib ?? null,
            issuedOn: instrument.issuedOn,
            dueDate: instrument.dueDate,
            scanFileId: instrument.scanFileId ?? null,
          },
        }),
      };
    }),
    settled: due.minus(left),
    certain: sum(
      planned
        .filter((p) => p.part.mode !== 'CHECK' && p.part.mode !== 'DRAFT')
        .map((p) => p.settled),
    ),
    stampDuty: sum(planned.map((p) => p.duty)),
    changes: planned.map((p) => p.change),
    mode: isSingle ? first.part.mode : 'MIXED',
    reference: isSingle ? (first.part.reference ?? null) : null,
  };
}
