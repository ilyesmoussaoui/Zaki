import type { Locale } from './locale.js';

const NBSP = '\u00a0';
const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

function split(value: string): { sign: string; whole: string; fraction: string } {
  const match = DECIMAL.exec(value);
  if (!match) throw new TypeError(`Not a decimal string: ${JSON.stringify(value)}`);
  const [, sign = '', whole = '0', fraction = ''] = match;
  return { sign, whole: whole.replace(/^0+(?=\d)/, ''), fraction };
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+$)/g, NBSP);

function join(value: string, minimumDecimals: number): string {
  const { sign, whole, fraction } = split(value);
  const kept = fraction.replace(/0+$/, '').padEnd(minimumDecimals, '0');
  const isZero = !/[1-9]/.test(whole + kept);
  return `${isZero ? '' : sign}${group(whole)}${kept ? `,${kept}` : ''}`;
}

/**
 * `"400671.5000"` → `400 671,50`. Works on the text, so no digit is ever lost to a float.
 * More than two significant decimals are shown rather than silently rounded away.
 */
export const formatAmount = (value: string): string => join(value, 2);

/** `"12.5000"` → `12,5`. Quantities carry no trailing zeros. */
export const formatQuantity = (value: string): string => join(value, 0);

/** `"19.0000"` → `19 %`. */
export const formatRate = (value: string): string => `${join(value, 0)}${NBSP}%`;

/** Counts, quotas and versions: whole numbers that are not money. */
export const formatCount = (value: number | bigint): string => join(value.toString(), 0);

/**
 * Reads what a person typed (`1 250,5`, `1250.50`) into a wire decimal, or `null`.
 * Four decimals at most, which is what the database keeps.
 */
export function parseDecimalInput(typed: string): string | null {
  const text = typed.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  const match = /^(-?)(\d{1,14})(?:\.(\d{0,4}))?$/.exec(text);
  if (!match) return null;
  const [, sign = '', whole = '', fraction = ''] = match;
  return `${sign}${whole.replace(/^0+(?=\d)/, '')}${fraction ? `.${fraction}` : ''}`;
}

/** `"2027-03-01"` → `01/03/2027`. A fiscal date has no time zone, so none is applied. */
export function formatDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new TypeError(`Not a date: ${JSON.stringify(isoDate)}`);
  return `${match[3]}/${match[2]}/${match[1]}`;
}

const algiers = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Algiers',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function algiersParts(instant: string | Date) {
  const parts = algiers.formatToParts(typeof instant === 'string' ? new Date(instant) : instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
}

/** An instant shown on an Algerian wall clock: `25/12/2026 21:05`. */
export function formatInstant(instant: string): string {
  const { date, time } = algiersParts(instant);
  return `${formatDate(date)} ${time}`;
}

/** The calendar day in Algiers for an instant, as `YYYY-MM-DD`. */
export const algiersDate = (instant: string | Date): string => algiersParts(instant).date;

const longDate: Record<Locale, Intl.DateTimeFormat> = {
  fr: new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: 'UTC' }),
  // Algerian month names (جانفي, فيفري), with Western digits.
  ar: new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'full', timeZone: 'UTC' }),
  en: new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }),
};

/** `vendredi 25 décembre 2026`, `الجمعة 25 ديسمبر 2026`. */
export const formatLongDate = (isoDate: string, locale: Locale): string =>
  longDate[locale].format(new Date(`${isoDate}T00:00:00Z`));

const longMonth: Record<Locale, Intl.DateTimeFormat> = {
  fr: new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
  ar: new Intl.DateTimeFormat('ar-DZ-u-nu-latn', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }),
  en: new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
};
/** `"2026-06"` → `juin 2026`, `جوان 2026`. */
export const formatMonth = (month: string, locale: Locale): string =>
  longMonth[locale].format(new Date(`${month}-01T00:00:00Z`));

/**
 * Reads a typed date: `25/12/2026`, `25-12-26`, `25122026` or `25/12` for the year of `today`.
 * Day first, as everyone writes it in Algeria. Returns `YYYY-MM-DD`, or `null`.
 */
export function parseDateInput(typed: string, today: string): string | null {
  const text = typed.trim();
  const parts =
    /^(\d{1,2})[/. -](\d{1,2})(?:[/. -](\d{2}|\d{4}))?$/.exec(text) ??
    /^(\d{2})(\d{2})(\d{4}|\d{2})?$/.exec(text);
  if (!parts) return null;
  const [, day = '', month = '', year = today.slice(0, 4)] = parts;
  const iso = `${year.padStart(4, '20')}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  // The 31st of a 30-day month rolls over instead of failing.
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}
