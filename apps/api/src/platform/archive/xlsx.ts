import { buildZip } from './zip.js';

/**
 * `text` stays text: Excel neither drops the zeros of a NIF nor runs a name that begins with
 * `=`. `amount` shows 2 decimals and `quantity` up to 4. Both keep the exact digits given.
 */
export type CellType = 'text' | 'amount' | 'quantity' | 'integer' | 'date';
export interface Column {
  readonly header: string;
  readonly type: CellType;
  /** In characters. */
  readonly width: number;
}
/** Numbers as decimal text, dates as `YYYY-MM-DD`. */
export type Cell = string | null;
export interface Sheet {
  readonly name: string;
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly Cell[])[];
  /** Lines above the table, for example the company and the period. */
  readonly title?: readonly string[];
  /** Printed in bold under the table. */
  readonly totals?: readonly Cell[];
  readonly rightToLeft?: boolean;
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Rows of a sheet in Excel, less some room for the titles. */
const MAX_ROWS = 1_048_000;

const STYLES: Readonly<Record<CellType, number>> = {
  text: 1,
  amount: 2,
  quantity: 3,
  integer: 4,
  date: 5,
};
const HEADER = 6;
const TITLE = 7;
/** The bold twin of each style. */
const BOLD = 7;

const escape = (text: string) =>
  text
    // XML 1.0 has no way to write these.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function letters(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : letters(Math.floor(index / 26) - 1) + letter;
}

const textCell = (at: string, style: number, value: string) =>
  `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;

const NUMBER = /^-?\d+(\.\d+)?$/;
/** Days since 30 December 1899, which is how Excel stores a date. */
const serial = (date: string) =>
  (Date.parse(`${date}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000;

function cell(at: string, column: Column, value: Cell, bold: boolean): string {
  const style = STYLES[column.type] + (bold ? BOLD : 0);
  if (value === null) return bold ? `<c r="${at}" s="${style}"/>` : '';
  if (column.type === 'text') return textCell(at, style, value);
  if (column.type === 'date') return `<c r="${at}" s="${style}"><v>${serial(value)}</v></c>`;
  // The digits go in as they are, so no amount passes through a binary float here.
  if (!NUMBER.test(value)) throw new Error(`Not a number for ${column.header}: ${value}`);
  return `<c r="${at}" s="${style}"><v>${value}</v></c>`;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function sheetXml(sheet: Sheet): string {
  const out: string[] = [];
  let at = 0;
  const row = (cells: string) => out.push(`<row r="${at}">${cells}</row>`);
  for (const line of sheet.title ?? []) {
    at += 1;
    row(textCell(`A${at}`, TITLE, line));
  }
  if (at > 0) at += 1;
  at += 1;
  const header = at;
  row(sheet.columns.map((c, i) => textCell(`${letters(i)}${at}`, HEADER, c.header)).join(''));
  const line = (cells: readonly Cell[], bold: boolean) => {
    at += 1;
    row(
      sheet.columns.map((c, i) => cell(`${letters(i)}${at}`, c, cells[i] ?? null, bold)).join(''),
    );
  };
  for (const cells of sheet.rows) line(cells, false);
  const last = at;
  if (sheet.totals) line(sheet.totals, true);
  const end = letters(sheet.columns.length - 1);
  const widths = sheet.columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`)
    .join('');
  return (
    `${XML}<worksheet ${MAIN}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<sheetViews><sheetView workbookViewId="0"${sheet.rightToLeft ? ' rightToLeft="1"' : ''}>` +
    `<pane ySplit="${header}" topLeftCell="A${header + 1}" activePane="bottomLeft" state="frozen"/>` +
    `</sheetView></sheetViews><cols>${widths}</cols><sheetData>${out.join('')}</sheetData>` +
    `<autoFilter ref="A${header}:${end}${last}"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`
  );
}

const border = (edge: string) =>
  `<border><left/><right/><top/><bottom style="${edge}"><color rgb="FFB8BDC6"/></bottom><diagonal/></border>`;
/** Number formats: 49 is text, 4 is #,##0.00, 3 is #,##0. */
const FORMATS = [49, 4, 164, 3, 165];
const xf = (format: number, font: number, fill: number, edge: number, wrap = false) =>
  `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${edge}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="${wrap ? 'center' : 'top'}"${wrap ? ' wrapText="1"' : ''}/></xf>`;
const STYLES_XML =
  `${XML}<styleSheet ${MAIN}><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00##"/>` +
  `<numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>` +
  `<fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts>` +
  `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFEDEFF3"/><bgColor indexed="64"/></patternFill></fill></fills>` +
  `<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>${border('hair')}${border('thin')}</borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="13">${xf(0, 0, 0, 0)}${FORMATS.map((f) => xf(f, 0, 0, 1)).join('')}` +
  `${xf(49, 1, 2, 2, true)}${xf(49, 1, 0, 0)}${FORMATS.map((f) => xf(f, 1, 2, 2)).join('')}</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Excel allows 31 characters, without these signs. */
const sheetName = (name: string, part: number) =>
  `${name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 27)}${part ? ` (${part + 1})` : ''}`;

/** A workbook without formulas, links or macros. The same content always gives the same bytes. */
export function buildXlsx(sheets: readonly Sheet[], at: Date): Uint8Array {
  const parts = sheets.flatMap((s) => {
    const pages = Math.max(1, Math.ceil(s.rows.length / MAX_ROWS));
    return Array.from({ length: pages }, (_, i): Sheet => {
      const { totals, ...rest } = s;
      return {
        ...rest,
        name: sheetName(s.name, i),
        rows: pages === 1 ? s.rows : s.rows.slice(i * MAX_ROWS, (i + 1) * MAX_ROWS),
        ...(totals && i === pages - 1 ? { totals } : {}),
      };
    });
  });
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const file = (path: string, text: string) => ({ path, bytes: Buffer.from(text, 'utf8') });
  const relation = (id: string, kind: string, target: string) =>
    `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${target}"/>`;
  const relations = (list: string) =>
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list}</Relationships>`;
  return buildZip(
    [
      file(
        '[Content_Types].xml',
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/>` +
          `<Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>` +
          parts
            .map(
              (_, i) =>
                `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`,
            )
            .join('') +
          `</Types>`,
      ),
      file('_rels/.rels', relations(relation('rId1', 'officeDocument', 'xl/workbook.xml'))),
      file(
        'xl/workbook.xml',
        `${XML}<workbook ${MAIN} xmlns:r="${REL}"><sheets>${parts
          .map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
          .join('')}</sheets></workbook>`,
      ),
      file(
        'xl/_rels/workbook.xml.rels',
        relations(
          parts
            .map((_, i) => relation(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`))
            .join('') + relation(`rId${parts.length + 1}`, 'styles', 'styles.xml'),
        ),
      ),
      file('xl/styles.xml', STYLES_XML),
      ...parts.map((s, i) => file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s))),
    ],
    at,
  );
}
