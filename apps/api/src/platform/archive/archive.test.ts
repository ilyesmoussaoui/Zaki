import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCsv, buildXlsx, buildZip, type Sheet } from './index.js';

const AT = new Date('2027-04-12T09:30:00.000Z');

function saved(name: string, bytes: Uint8Array): string {
  const path = join(mkdtempSync(join(tmpdir(), 'zaki-')), name);
  writeFileSync(path, bytes);
  return path;
}
const python = (script: string, path: string) =>
  JSON.parse(execFileSync('python3', ['-I', '-c', script, path], { encoding: 'utf8' })) as unknown;

describe('ZIP', () => {
  it('opens in another program, with names in Arabic and French', () => {
    const files = [
      { path: '05_fiscal/État 104.csv', bytes: Buffer.from('a;b') },
      { path: 'قاموس.txt', bytes: Buffer.from('é'.repeat(10_000)) },
      { path: 'empty', bytes: Buffer.alloc(0) },
    ];
    const zip = buildZip(files, AT);
    const read = python(
      `import sys,zipfile,json
z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
print(json.dumps([[i.filename,i.file_size,list(i.date_time)] for i in z.infolist()]))`,
      saved('a.zip', zip),
    );
    const date = [2027, 4, 12, 9, 30, 0];
    expect(read).toEqual(files.map((f) => [f.path, f.bytes.length, date]));
    expect(buildZip(files, AT)).toEqual(zip);
  });
});

const sheet: Sheet = {
  name: 'État 104: 2027',
  title: ['SARL Épicerie & Fils', 'NIF 000016001234567'],
  columns: [
    { header: 'Nom', type: 'text', width: 30 },
    { header: 'NIF', type: 'text', width: 20 },
    { header: 'HT', type: 'amount', width: 16 },
    { header: 'Date', type: 'date', width: 12 },
  ],
  rows: [
    ['=HYPERLINK("http://x")', '000016001234567', '99999999999999.9900', '2027-01-04'],
    ['مؤسسة <النور>\u0001', null, '-0.0500', null],
  ],
  totals: [null, null, '99999999999999.9400', null],
};

describe('Excel', () => {
  it('keeps text as text, digits as given, and has no formula', () => {
    const cells = python(
      `import sys,zipfile,json,re
import xml.etree.ElementTree as E
z=zipfile.ZipFile(sys.argv[1])
for n in z.namelist(): E.fromstring(z.read(n))
n='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
s=E.fromstring(z.read('xl/worksheets/sheet1.xml'))
assert s.find('.//'+n+'f') is None
print(json.dumps([[c.get('r'),c.get('t'),''.join(c.itertext())] for c in s.iter(n+'c')]))`,
      saved('a.xlsx', buildXlsx([sheet], AT)),
    );
    expect(cells).toEqual([
      ['A1', 'inlineStr', 'SARL Épicerie & Fils'],
      ['A2', 'inlineStr', 'NIF 000016001234567'],
      ['A4', 'inlineStr', 'Nom'],
      ['B4', 'inlineStr', 'NIF'],
      ['C4', 'inlineStr', 'HT'],
      ['D4', 'inlineStr', 'Date'],
      ['A5', 'inlineStr', '=HYPERLINK("http://x")'],
      ['B5', 'inlineStr', '000016001234567'],
      ['C5', null, '99999999999999.9900'],
      ['D5', null, '46391'],
      ['A6', 'inlineStr', 'مؤسسة <النور>'],
      ['C6', null, '-0.0500'],
      ['A7', null, ''],
      ['B7', null, ''],
      ['C7', null, '99999999999999.9400'],
      ['D7', null, ''],
    ]);
  });

  it('refuses something that is not a number in a number column', () => {
    const bad = { ...sheet, rows: [['a', 'b', '1,5', null]] };
    expect(() => buildXlsx([bad], AT)).toThrow('Not a number');
  });
});

describe('CSV', () => {
  it('quotes text and leaves numbers and dates bare', () => {
    expect(
      Buffer.from(buildCsv(sheet.columns, [['a "b"; c', '0016', '1.0000', null]])).toString(),
    ).toBe('\ufeff"Nom";"NIF";"HT";"Date"\r\n"a ""b""; c";"0016";1.0000;\r\n');
  });

  it('gives a spreadsheet no formula to run, and leaves harmless text alone', () => {
    const cells = (value: string) =>
      Buffer.from(buildCsv(sheet.columns, [[value, '', null, null]]))
        .toString()
        .split('\r\n')[1];
    for (const attack of ['=1+1', '@SUM(A1)', "+cmd|' /C calc'!A0", '-2+HYPERLINK(1)', '\t=1'])
      expect(cells(attack)).toBe(`"'${attack}";"";;`);
    const key = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA+/a=\n-----END PUBLIC KEY-----\n';
    for (const text of ['+213 21 00 00 00', '-aB_3', 'a=b', "l'eau", key])
      expect(cells(text)).toBe(`"${text}";"";;`);
  });
});
