import { type api, type BodyOf } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { compare, isNegative } from '../decimal.js';

export type PackagingInput = NonNullable<
  BodyOf<typeof api.salesDocuments.save>['packagingDeposits']
>;

/** The packaging of a document, in the shape the server wants it back. */
export const inputOf = (items: readonly api.DocumentDeposit[] = []): PackagingInput =>
  items.map(({ returnableId, quantity, unitDeposit }) => ({ returnableId, quantity, unitDeposit }));

/** A whole number of crates, or null. An empty field is none. */
export function countedOf(text: string): string | null {
  const count = text.trim() === '' ? '0' : parseDecimalInput(text);
  if (count === null || isNegative(count) || /\.\d*[1-9]/.test(count)) return null;
  return count.replace(/\.0*$/, '');
}

/** What was counted on a return, or null while one count is wrong or above what was billed. */
export function returnedOf(
  billed: readonly api.DocumentDeposit[],
  typed: Readonly<Record<string, string>>,
): PackagingInput | null {
  const counts = billed.map(({ returnableId, quantity }) => ({
    returnableId,
    most: quantity,
    quantity: countedOf(typed[returnableId] ?? quantity),
  }));
  const wanted: PackagingInput = [];
  for (const { returnableId, quantity, most } of counts) {
    if (quantity === null || compare(quantity, most) > 0) return null;
    if (compare(quantity, '0') > 0) wanted.push({ returnableId, quantity });
  }
  return wanted;
}
