/** Removes the spaces and dots people type. Keeps letters, zeros, slashes and dashes. */
export const normaliseIdentifier = (value: string): string =>
  value
    .normalize('NFC')
    .replace(/[\s.]+/gu, '')
    .toUpperCase();
