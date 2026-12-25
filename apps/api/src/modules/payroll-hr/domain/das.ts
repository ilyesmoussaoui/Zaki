import { roundMoney, sum, type Decimal } from '@zaki/fiscal-engine';
import type { IsoDate } from './calendar.js';
import {
  compactDate,
  digitsOnly,
  money,
  plain,
  slashDate,
  wholeDays,
  type TextFile,
} from './files.js';

/**
 * Annual declarations of salaries (DAS). Layouts: "Guide télé-déclaration" of the CNAS, and
 * the manual of the CACOBATPH's DAS software, version 1.0.47.
 */
export interface DasWorker {
  readonly socialSecurityNo: string | null;
  readonly lastName: string;
  readonly firstName: string;
  readonly birthDate: IsoDate | null;
  readonly birthDatePresumed: boolean;
  readonly birthPlace: string | null;
  readonly sex: string | null;
  readonly maritalStatus: string | null;
  readonly nationalityCode: string;
  readonly nationalId: string | null;
  readonly birthCertificateNo: string | null;
  readonly fatherFirstName: string | null;
  readonly motherLastName: string | null;
  readonly motherFirstName: string | null;
  readonly address: string | null;
  readonly city: string | null;
  readonly postalCode: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly bankName: string | null;
  readonly rib: string | null;
  readonly ccpAccount: string | null;
  readonly jobTitle: string | null;
  readonly hiredOn: IsoDate;
  readonly leftOn: IsoDate | null;
  /** Four quarters: paid days and contributory pay. */
  readonly quarters: readonly { readonly days: Decimal; readonly amount: Decimal }[];
}
export interface DasEmployer {
  readonly cnasEmployerNumber: string | null;
  readonly cnasPaymentCentre: string | null;
  readonly cacobatphNumber: string | null;
  readonly legalName: string;
  readonly tradeName: string | null;
  readonly address: string;
}
export interface DasInput {
  readonly year: number;
  readonly complementary: boolean;
  readonly employer: DasEmployer;
  readonly workers: readonly DasWorker[];
}

const total = (w: DasWorker) => sum(w.quarters.map((q) => q.amount));
const inYear = (date: IsoDate | null, year: number) =>
  date !== null && date.startsWith(`${year}-`) ? date : null;

// CNAS ---------------------------------------------------------------------------------

/** Longer text is cut, a longer number is refused: a cut amount would be a wrong amount. */
const alpha = (text: string, width: number) => text.slice(0, width).padEnd(width, ' ');
function numeric(digits: string, width: number): string {
  if (digits.length > width) throw new RangeError(`More than ${width} digits`);
  return digits.padStart(width, '0');
}
const centimes = (value: Decimal, width: number) =>
  numeric(roundMoney(value).times(100).toFixed(0), width);

/** Two files of fixed-width lines: the employer, and one line per worker. */
export function cnasDas({ year, complementary, employer, workers }: DasInput): TextFile[] {
  const number = numeric(digitsOnly(employer.cnasEmployerNumber), 10);
  const header = [
    number,
    complementary ? 'C' : 'N',
    String(year),
    numeric(digitsOnly(employer.cnasPaymentCentre), 5),
    alpha(plain(employer.tradeName ?? employer.legalName), 30),
    alpha(plain(employer.legalName), 30),
    alpha(plain(employer.address), 50),
    ...[0, 1, 2, 3].map((q) =>
      centimes(sum(workers.flatMap((w) => w.quarters[q]?.amount ?? [])), 16),
    ),
    centimes(sum(workers.map(total)), 16),
    numeric(String(workers.length), 6),
  ].join('');
  const lines = workers.map((w, index) =>
    [
      number,
      String(year),
      numeric(String(index + 1), 6),
      numeric(digitsOnly(w.socialSecurityNo), 12),
      alpha(plain(w.lastName), 25),
      alpha(plain(w.firstName), 25),
      alpha(compactDate(w.birthDate), 8),
      ...w.quarters.flatMap((q) => [numeric(wholeDays(q.days), 3), 'J', centimes(q.amount, 10)]),
      centimes(total(w), 12),
      alpha(compactDate(w.hiredOn), 8),
      alpha(compactDate(inYear(w.leftOn, year)), 8),
      alpha(plain(w.jobTitle), 20),
    ].join(''),
  );
  const yy = String(year).slice(2);
  const file = (letter: 'E' | 'S', rows: readonly string[]): TextFile => ({
    name: `D${yy}${letter}${number}.TXT`,
    mimeType: 'text/plain; charset=us-ascii',
    text: rows.map((row) => `${row}\r\n`).join(''),
  });
  return [file('E', [header]), file('S', lines)];
}

// CACOBATPH ----------------------------------------------------------------------------

/** One file, fields separated by semicolons, two header lines. */
export function cacobatphDas({ year, complementary, employer, workers }: DasInput): TextFile {
  const number = plain(employer.cacobatphNumber).slice(0, 8);
  const field = (text: string | null, max: number) =>
    plain(text).replaceAll(';', ' ').slice(0, max);
  const line = (fields: readonly string[]) => `${fields.join(';')};\r\n`;
  const rows = workers.map((w) => {
    const days = sum(w.quarters.map((q) => q.days));
    const leftOn = inYear(w.leftOn, year);
    const enteredOn = inYear(w.hiredOn, year);
    return line([
      digitsOnly(w.socialSecurityNo),
      field(w.lastName, 30),
      field(w.firstName, 30),
      w.maritalStatus === 'MARRIED' ? 'M' : 'C',
      w.birthDatePresumed && w.birthDate
        ? `01/01/${w.birthDate.slice(0, 4)}`
        : slashDate(w.birthDate),
      field(w.birthPlace, 40),
      field(w.address, 50),
      field(w.city, 50),
      field(w.postalCode, 5),
      w.birthDatePresumed ? 'O' : 'N',
      w.nationalityCode === ALGERIAN ? 'N' : 'O',
      field(w.ccpAccount, 20),
      digitsOnly(w.rib),
      field(w.bankName, 10),
      '',
      field(w.jobTitle, 25),
      money(total(w)),
      wholeDays(days),
      'J',
      // One movement per worker: an exit is the later one.
      slashDate(leftOn ?? enteredOn),
      leftOn ? 'S' : enteredOn ? 'E' : '',
      w.sex ?? '',
      digitsOnly(w.phone).slice(0, 10),
      (w.email ?? '').length <= 40 ? (w.email ?? '') : '',
      '',
      w.nationalityCode,
      field(w.fatherFirstName, 30),
      field(w.motherLastName, 30),
      field(w.motherFirstName, 30),
      digitsOnly(w.nationalId).slice(0, 18),
      field(w.birthCertificateNo, 5),
    ]);
  });
  return {
    name: `${number}_DAS_${year}.txt`,
    mimeType: 'text/plain; charset=us-ascii',
    text: [
      line(['DAS CACOBATPH VER 3.0']),
      line([
        number,
        String(year),
        complementary ? '2' : '1',
        money(sum(workers.map(total))),
        String(workers.length),
      ]),
      ...rows,
    ].join(''),
  };
}
const ALGERIAN = '004';

// What the fund would refuse -----------------------------------------------------------

export interface Missing {
  readonly field: string;
  readonly severity: 'BLOCKING' | 'WARNING';
}
const missing = (
  severity: Missing['severity'],
  checks: Readonly<Record<string, boolean>>,
): Missing[] =>
  Object.entries(checks)
    .filter(([, isMissing]) => isMissing)
    .map(([field]) => ({ field, severity }));
const empty = (text: string | null) => !text || text.trim() === '';

export type Fund = 'CNAS' | 'CACOBATPH';
export const missingOnEmployer = (e: DasEmployer, fund: Fund): Missing[] =>
  fund === 'CNAS'
    ? missing('BLOCKING', {
        cnasEmployerNumber: digitsOnly(e.cnasEmployerNumber).length !== 10,
        cnasPaymentCentre: digitsOnly(e.cnasPaymentCentre).length !== 5,
      })
    : missing('BLOCKING', { cacobatphNumber: plain(e.cacobatphNumber).length !== 8 });

export function missingOnWorker(w: Omit<DasWorker, 'quarters'>, fund: Fund): Missing[] {
  const common = {
    socialSecurityNo: digitsOnly(w.socialSecurityNo).length !== 12,
    birthDate: w.birthDate === null,
  };
  if (fund === 'CNAS') {
    return [...missing('BLOCKING', common), ...missing('WARNING', { jobTitle: empty(w.jobTitle) })];
  }
  return [
    ...missing('BLOCKING', {
      ...common,
      birthPlace: empty(w.birthPlace),
      maritalStatus: w.maritalStatus === null,
      sex: w.sex === null,
      address: plain(w.address).length < 15,
      city: empty(w.city),
      jobTitle: plain(w.jobTitle).length < 5,
    }),
    ...missing('WARNING', {
      fatherFirstName: empty(w.fatherFirstName),
      motherLastName: empty(w.motherLastName),
      motherFirstName: empty(w.motherFirstName),
      nationalId: empty(w.nationalId),
    }),
  ];
}

/** The fund behind a contribution of the ruleset, `null` for any other payslip line. */
export const fundOf = (scheme: string): Fund | null =>
  scheme.startsWith('CACOBATPH') ? 'CACOBATPH' : scheme === 'CNAS' ? 'CNAS' : null;
