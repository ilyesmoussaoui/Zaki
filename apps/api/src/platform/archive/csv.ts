import type { Cell, Column } from './xlsx.js';

const quoted = (value: string) => `"${value.replace(/"/g, '""')}"`;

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
          return c.type === 'text' ? quoted(value) : value;
        })
        .join(';'),
    );
  }
  return Buffer.from(`\ufeff${lines.join('\r\n')}\r\n`, 'utf8');
}
