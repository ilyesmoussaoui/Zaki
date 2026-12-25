/** A file that French and Arabic Excel open by a double click. */
type Cell = string | null;

/** `1250.5000` becomes `1250,50`. Finer decimals are kept, never rounded. */
export const csvAmount = (amount: string): string =>
  amount.replace(/^(-?\d+)\.(\d{2})(\d*?)0*$/, '$1,$2$3');
export const csvDate = (date: string | null): string =>
  date ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : '';

/** Text typed by people: a leading sign would be run as a formula. */
export const csvText = (text: Cell): string => {
  const safe = /^[=+\-@\t\r]/.test(text ?? '') ? `'${text}` : (text ?? '');
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** The first character tells Excel that the text is UTF-8. */
export const csvFile = (rows: readonly (readonly string[])[]): string =>
  `\uFEFF${rows.map((cells) => cells.join(';')).join('\r\n')}\r\n`;
