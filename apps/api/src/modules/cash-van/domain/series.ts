import type { VanDocumentType } from '@zaki/contracts';

/** Everything a phone numbers by itself. */
export const VAN_DOCUMENTS = [
  'BL',
  'FACTURE',
  'PAYMENT_RECEIPT',
  'PAYMENT_OUT',
  'STOCK_OPERATION',
] as const satisfies readonly VanDocumentType[];

/** A tour that leaves in the last days of December needs the numbers of the next year too. */
export function yearsOf(tourDate: string): number[] {
  const year = Number(tourDate.slice(0, 4));
  return tourDate.slice(5) >= '12-15' ? [year, year + 1] : [year];
}

/** How long a phone may sell without having spoken to the office. */
export const DAYS_ALONE = 3;
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
