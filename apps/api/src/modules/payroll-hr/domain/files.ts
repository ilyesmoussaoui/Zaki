import { D, roundMoney, type Decimal } from '@zaki/fiscal-engine';
import type { IsoDate } from './calendar.js';

/** Text files for the funds and for the bank. */
export interface TextFile {
  readonly name: string;
  readonly mimeType: string;
  readonly text: string;
}

/** Capitals without accents: what a fixed-width file can carry safely. */
export const plain = (text: string | null | undefined): string =>
  (text ?? '')
    .replace(/[œŒ]/g, 'OE')
    .replace(/[æÆ]/g, 'AE')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘`´]/g, "'")
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

export const digitsOnly = (text: string | null | undefined): string =>
  (text ?? '').replace(/\D/g, '');

export const compactDate = (date: IsoDate | null): string =>
  date ? `${date.slice(8, 10)}${date.slice(5, 7)}${date.slice(0, 4)}` : '';
export const slashDate = (date: IsoDate | null): string =>
  date ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : '';
export const money = (value: Decimal): string => roundMoney(value).toFixed(2);
export const wholeDays = (value: Decimal): string => D(value).toDecimalPlaces(0).toFixed(0);

/** A cell that a spreadsheet would run as a formula is made plain text. */
const cell = (value: string): string => {
  const safe = /^[=+@\t\r]|^-(?!\d+(\.\d+)?$)/.test(value) ? `'${value}` : value;
  return /[";\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};
/** For Excel in French: semicolons and a byte order mark, so that accents survive. */
export const csv = (name: string, rows: readonly (readonly string[])[]): TextFile => ({
  name,
  mimeType: 'text/csv; charset=utf-8',
  text: `\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`,
});
