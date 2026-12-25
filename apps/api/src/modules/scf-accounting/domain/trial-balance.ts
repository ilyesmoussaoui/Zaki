import { creditSide, D, debitSide, sum, toAmount, ZERO, type Decimal } from './amounts.js';
import { CLASSES, parentCode } from './chart.js';

export interface SixColumns {
  readonly openingDebit: string;
  readonly openingCredit: string;
  readonly debit: string;
  readonly credit: string;
  readonly closingDebit: string;
  readonly closingCredit: string;
}
export interface Movement {
  readonly bucket: 'OPEN' | 'PRIOR' | 'MOVE';
  readonly debit: string;
  readonly credit: string;
}
/** One account, or one partner of an account: opening and closing are net. */
export function sixColumns(rows: readonly Movement[]): SixColumns {
  const before = rows.filter((r) => r.bucket !== 'MOVE');
  const during = rows.filter((r) => r.bucket === 'MOVE');
  const opening = net(before);
  const debit = sum(during.map((r) => r.debit));
  const credit = sum(during.map((r) => r.credit));
  const closing = opening.plus(debit).minus(credit);
  return {
    openingDebit: debitSide(opening),
    openingCredit: creditSide(opening),
    debit: toAmount(debit),
    credit: toAmount(credit),
    closingDebit: debitSide(closing),
    closingCredit: creditSide(closing),
  };
}
export const net = (
  rows: readonly { readonly debit: string; readonly credit: string }[],
): Decimal => rows.reduce((total, r) => total.plus(D(r.debit)).minus(D(r.credit)), ZERO);

/** A total adds the columns. Netting them would hide who owes and who is owed. */
export function addColumns(rows: readonly SixColumns[]): SixColumns {
  const total = (column: keyof SixColumns) => toAmount(sum(rows.map((r) => r[column])));
  return {
    openingDebit: total('openingDebit'),
    openingCredit: total('openingCredit'),
    debit: total('debit'),
    credit: total('credit'),
    closingDebit: total('closingDebit'),
    closingCredit: total('closingCredit'),
  };
}
export const isBalanced = (t: SixColumns): boolean =>
  t.openingDebit === t.openingCredit && t.debit === t.credit && t.closingDebit === t.closingCredit;

export interface AccountRow extends SixColumns {
  readonly code: string;
}
export interface PresentedRow extends AccountRow {
  readonly nameFr: string;
  readonly nameAr: string | null;
  readonly isTotal: boolean;
}

/** Accounts by code. Each group of two digits and each class ends with its total. */
export function presentRows(
  accounts: readonly AccountRow[],
  names: ReadonlyMap<string, { readonly nameFr: string; readonly nameAr: string | null }>,
  level: '2' | '3' | 'all',
): PresentedRow[] {
  const codes = new Set(names.keys());
  const digits = level === 'all' ? Infinity : level === '3' ? 3 : 2;
  /** The account itself, or its heading with the number of digits asked for. */
  const shown = (code: string): string => {
    let result = code;
    while (result.length > digits) {
      const above = parentCode(result, codes);
      if (!above || above.length < 2) break;
      result = above;
    }
    return result;
  };
  const rows = group(accounts, (a) => shown(a.code)).map(([code, members]) => ({
    code,
    ...named(code, names),
    isTotal: false,
    ...addColumns(members),
  }));
  const result: PresentedRow[] = [];
  for (const [classCode, inClass] of group(rows, (r) => r.code.slice(0, 1))) {
    for (const [code, members] of group(inClass, (r) => r.code.slice(0, 2))) {
      result.push(...members);
      if (level !== '2' && members.length > 1) {
        result.push({ code, ...named(code, names), isTotal: true, ...addColumns(members) });
      }
    }
    const label = CLASSES[classCode];
    result.push({
      code: classCode,
      nameFr: label?.fr ?? classCode,
      nameAr: label?.ar ?? null,
      isTotal: true,
      ...addColumns(inClass),
    });
  }
  return result;
}
const named = (code: string, names: Parameters<typeof presentRows>[1]) => ({
  nameFr: names.get(code)?.nameFr ?? code,
  nameAr: names.get(code)?.nameAr ?? null,
});

/** Groups in order of first appearance. */
export function group<T>(rows: readonly T[], keyOf: (row: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const members = groups.get(key);
    if (members) members.push(row);
    else groups.set(key, [row]);
  }
  return [...groups];
}
