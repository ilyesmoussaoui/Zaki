import { D, sum, toAmount, ZERO, type Decimal } from './amounts.js';
import { group } from './trial-balance.js';

export interface OpenLine {
  readonly id: string;
  readonly reference: string | null;
  readonly debit: string;
  readonly credit: string;
}
const netOf = (line: OpenLine): Decimal => D(line.debit).minus(D(line.credit));

/**
 * Matches of one partner that leave no doubt, in this order: lines with the same reference
 * that cancel out, one debit and one credit of an amount nobody else has, and finally all the
 * rest when it comes to zero. Two invoices of the same amount are left to the accountant.
 */
export function autoMatches(lines: readonly OpenLine[]): string[][] {
  const matches: string[][] = [];
  let left = [...lines];
  const take = (members: readonly OpenLine[]) => {
    matches.push(members.map((l) => l.id));
    const taken = new Set(members);
    left = left.filter((l) => !taken.has(l));
  };
  for (const [reference, members] of group(left, (l) => l.reference ?? '')) {
    if (reference && members.length > 1 && sum(members.map(netOf)).isZero()) take(members);
  }
  for (const [, members] of group(left, (l) => toAmount(netOf(l).abs()))) {
    const [one, other] = members;
    if (one && other && members.length === 2 && netOf(one).plus(netOf(other)).isZero()) {
      take(members);
    }
  }
  if (left.length > 1 && left.reduce((t, l) => t.plus(netOf(l)), ZERO).isZero()) take(left);
  return matches;
}

/** AA, AB, … AZ, BA, … ZZ, AAA. */
export function nextLetter(last: string | null): string {
  if (!last) return 'AA';
  const letters = [...last];
  for (let i = letters.length - 1; i >= 0; i -= 1) {
    const code = last.charCodeAt(i);
    if (code < 90) {
      letters[i] = String.fromCharCode(code + 1);
      return letters.join('');
    }
    letters[i] = 'A';
  }
  return `A${letters.join('')}`;
}
