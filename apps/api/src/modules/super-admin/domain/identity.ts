/**
 * Company identifiers are text: leading zeros matter. An unusual format is a warning and not an
 * error, because the official formats have exceptions (fiscal-dz.md, section 9.3).
 */
export type IdentityField = 'nif' | 'nis' | 'rc' | 'ai';

export interface IdentityWarning {
  readonly code: 'unusual_format' | 'nif_used_by_other_tenant';
  readonly field: IdentityField;
}

/** Removes the spaces and dots people type; keeps letters, zeros, slashes and dashes. */
export function normaliseIdentifier(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[\s.]+/gu, '')
    .toUpperCase();
}

const USUAL: Record<IdentityField, RegExp> = {
  // 15 digits for a company; 18 or 20 when it is built on a personal identity number.
  nif: /^(\d{15}|\d{18}|\d{20})$/,
  nis: /^(\d{15}|\d{18})$/,
  // Wilaya and class, letter, number, year. For example 16/00-0012345B21.
  rc: /^\d{2}\/?\d{2}-?\d{6,8}[A-Z]\d{2}$/,
  ai: /^\d{8,13}$/,
};

export function identityWarnings(identity: Record<IdentityField, string>): IdentityWarning[] {
  return (Object.keys(USUAL) as IdentityField[])
    .filter((field) => !USUAL[field].test(identity[field]))
    .map((field) => ({ code: 'unusual_format', field }));
}
