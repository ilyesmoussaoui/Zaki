import type { api } from '@zaki/contracts';
import type { z } from 'zod';

export type BarcodeType = z.output<typeof api.barcodeType>;

/** GS1 check digit: weights 3 and 1 from the right, over the digits before it. */
function hasValidCheckDigit(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length - 1; i += 1) {
    const digit = digits.charCodeAt(digits.length - 2 - i) - 48;
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10 === digits.charCodeAt(digits.length - 1) - 48;
}

const LENGTHS: Readonly<Partial<Record<BarcodeType, number>>> = {
  EAN13: 13,
  EAN8: 8,
  UPCA: 12,
  ITF14: 14,
};

/** False when a code cannot be what it is said to be, usually a digit typed wrong. */
export function isValidBarcode(code: string, type: BarcodeType): boolean {
  const length = LENGTHS[type];
  if (length === undefined) return code.length > 0;
  return /^\d+$/.test(code) && code.length === length && hasValidCheckDigit(code);
}

export function detectBarcodeType(code: string): BarcodeType {
  const fits = (Object.keys(LENGTHS) as BarcodeType[]).find((type) => isValidBarcode(code, type));
  return fits ?? (/^\d+$/.test(code) ? 'INTERNAL' : 'CODE128');
}

/**
 * A scanner may read the same label as 12 or 13 digits: a UPC-A code is an EAN-13 with a leading
 * zero. Both spellings are looked up.
 */
export function barcodeSpellings(code: string): string[] {
  if (/^\d{12}$/.test(code)) return [code, `0${code}`];
  if (/^0\d{12}$/.test(code)) return [code, code.slice(1)];
  return [code];
}
