/**
 * Exact arithmetic on the decimal strings of the API, for the few figures a screen must work
 * out by itself, such as the change to hand back. Totals and taxes always come from the server.
 */
const PLACES = 4;
const ONE = 10n ** BigInt(PLACES);

function units(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,4})\d*)?$/.exec(value);
  if (!match) throw new TypeError(`Not a decimal string: ${JSON.stringify(value)}`);
  const [, sign = '', whole = '0', fraction = ''] = match;
  const size = BigInt(whole) * ONE + BigInt(fraction.padEnd(PLACES, '0'));
  return sign ? -size : size;
}
function text(size: bigint): string {
  const positive = size < 0n ? -size : size;
  const fraction = (positive % ONE).toString().padStart(PLACES, '0');
  return `${size < 0n ? '-' : ''}${positive / ONE}.${fraction}`;
}
/** Half up, away from zero, as the law rounds. */
function divide(top: bigint, bottom: bigint): bigint {
  const negative = top < 0n !== bottom < 0n;
  const [a, b] = [top < 0n ? -top : top, bottom < 0n ? -bottom : bottom];
  const result = (a * 2n + b) / (b * 2n);
  return negative ? -result : result;
}

export const sum = (values: readonly string[]): string =>
  text(values.reduce((total, value) => total + units(value), 0n));
export const add = (a: string, b: string): string => text(units(a) + units(b));
export const subtract = (a: string, b: string): string => text(units(a) - units(b));
export const negate = (value: string): string => text(-units(value));
export const compare = (a: string, b: string): number => {
  const gap = units(a) - units(b);
  return gap < 0n ? -1 : gap > 0n ? 1 : 0;
};
export const isZero = (value: string): boolean => units(value) === 0n;
export const isNegative = (value: string): boolean => units(value) < 0n;
export const isPositive = (value: string): boolean => units(value) > 0n;
export const multiply = (a: string, b: string): string => text(divide(units(a) * units(b), ONE));
export const quotient = (a: string, b: string): string => text(divide(units(a) * ONE, units(b)));
export const round = (value: string, places: 0 | 1 | 2): string => {
  const step = 10n ** BigInt(PLACES - places);
  return text(divide(units(value), step) * step);
};
/** How much of `whole` is `part`, for the length of a bar. Never for a figure on screen. */
export const share = (part: string, whole: string): number =>
  isZero(whole) ? (isPositive(part) ? 100 : 0) : Number((units(part) * 1000n) / units(whole)) / 10;

/** A figure as a person would type it: a comma, no trailing zeros. */
export const typing = (value: string | null | undefined): string =>
  value == null
    ? ''
    : value
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, '')
        .replace('.', ',');
