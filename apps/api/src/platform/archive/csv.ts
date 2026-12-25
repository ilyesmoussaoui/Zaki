import type { Cell, Column } from './xlsx.js';

const quoted = (value: string) => `"${value.replace(/"/g, '""')}"`;
/** The offline check of the inspection pack reads these keys back, so they must stay exact. */
const PEM = /^-----BEGIN PUBLIC KEY-----\s[\w+/=\s]+-----END PUBLIC KEY-----\s*$/;
/**
 * Quotes do not stop a spreadsheet from running a client's name that begins with `=`. An
 * apostrophe does. Phone numbers and signatures, which hold nothing that can run, stay exact.
 */
const inert = (value: string) =>
  /^[=@\t\r]|^[+-](?![\w .-]*$)/.test(value) && !PEM.test(value) ? `'${value}` : value;

/**
 * UTF-8 with BOM, `;` between fields, `.` in numbers and ISO dates (fiscal-dz.md, section
 * 11.3). Text is always quoted, so identifiers keep their zeros in tools that read the quotes.
 */
export function buildCsv(columns: readonly Column[], rows: Iterable<readonly Cell[]>): Uint8Array {
  const lines = [columns.map((c) => quoted(c.header)).join(';')];
  for (const row of rows) {
    lines.push(
      columns
        .map((c, i) => {
          const value = row[i] ?? null;
          if (value === null) return '';
          return c.type === 'text' ? quoted(inert(value)) : value;
        })
        .join(';'),
    );
  }
  return Buffer.from(`\ufeff${lines.join('\r\n')}\r\n`, 'utf8');
}
