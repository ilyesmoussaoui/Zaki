import { D, toAmount, type Decimal } from '@zaki/fiscal-engine';
import { AppError } from '../../platform/kernel/index.js';
import type { IsoDate } from './domain/calendar.js';

/** Between database values and the exact values of the domain. */
interface Stored {
  toFixed(places?: number): string;
}
export const exact = (value: Stored): Decimal => D(value.toFixed());
export const exactOrNull = (value: Stored | null): Decimal | null =>
  value === null ? null : exact(value);
export const amount = (value: Stored): string => toAmount(value.toFixed());
export const amountOrNull = (value: Stored | null): string | null =>
  value === null ? null : amount(value);

export const toDb = (date: IsoDate): Date => new Date(`${date}T00:00:00Z`);
export const toDbOrNull = (date: IsoDate | null | undefined): Date | null =>
  date ? toDb(date) : null;
export const fromDb = (date: Date): IsoDate => date.toISOString().slice(0, 10);
export const fromDbOrNull = (date: Date | null): IsoDate | null => (date ? fromDb(date) : null);

/** The keys that were sent, without those left out. `null` stays: it empties the field. */
export const sent = <T extends object>(values: T) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };

export const invalid = (path: string, code: string): AppError =>
  new AppError('request.invalid', { fields: [{ path, code }] });
export const found = <T>(row: T | null | undefined): T => {
  if (row === null || row === undefined) throw new AppError('resource.not_found');
  return row;
};
/** For `updateMany` with the version in its filter. */
export const updated = ({ count }: { count: number }): void => {
  if (count === 0) throw new AppError('resource.version_conflict');
};
export const fullName = (e: { lastName: string; firstName: string }): string =>
  `${e.lastName} ${e.firstName}`;
export const fullNameAr = (e: {
  lastNameAr: string | null;
  firstNameAr: string | null;
}): string | null => [e.lastNameAr, e.firstNameAr].filter(Boolean).join(' ') || null;
