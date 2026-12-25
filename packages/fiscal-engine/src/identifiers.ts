/** Algerian identifiers are text: a leading zero is part of the number. */
export type IdentifierKind = 'NIF' | 'NIS' | 'RC' | 'AI';

/** No official text gives these formats, so an unusual value is only a warning. */
const FORMATS: Readonly<Record<IdentifierKind, RegExp>> = {
  NIF: /^(\d{15}|\d{20})$/,
  NIS: /^\d{15}$/,
  AI: /^\d{11}$/,
  // Wilaya, a slash, year and serial, a letter, the activity: 16/00-0000001B27.
  RC: /^\d{2}\/?\d{2}-?\d{5,8}[A-Z]\d{2}$/,
};

/** Spaces and dots people type for reading. Letters are kept, in upper case. */
export const normaliseIdentifier = (value: string): string =>
  value.normalize('NFKC').replace(/[\s.]/g, '').toUpperCase();

export const looksLike = (kind: IdentifierKind, value: string): boolean =>
  FORMATS[kind].test(normaliseIdentifier(value));
