import { D, toAmount, type Decimal } from '@zaki/fiscal-engine';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RULESET as ruleset } from '../tests/ruleset.js';
import { advancesDue } from './advances.js';
import { guessLayout, readAttendance, readTime, type ClockedEmployee } from './attendance-file.js';
import { cacobatphDas, cnasDas, missingOnWorker, type DasWorker } from './das.js';
import { DEFAULT_RUBRIQUES } from './default-rubriques.js';
import { addUp, difference, figuresOf, NOTHING } from './figures.js';
import { csv, plain } from './files.js';
import { evaluate, FormulaError, parseFormula } from './formula.js';
import { leaveBalance } from './leave.js';
import { buildSlip, type AppliedRubrique, type SlipFacts } from './slip.js';
import { countMonth, dailyHoursOf, type DayRecord, type Leave, type TimeRules } from './time.js';
import { EXAMPLE, VARIABLE_NAMES } from './variables.js';

const amounts = (values: readonly Decimal[]) => values.map((v) => v.toFixed(2));
const RULES: TimeRules = {
  restDays: [5, 6],
  breakMinutes: 60,
  lateToleranceMinutes: 10,
  overtimeWeekday: 50,
  overtimeNight: 75,
  overtimeRestDay: 100,
  holidays: new Set(['2027-01-12']),
};
const MONTH = '2027-01';
const EIGHT = dailyHoursOf(D('173.33'), [5, 6]);
describe('formulas', () => {
  const run = (text: string) => evaluate(parseFormula(text, VARIABLE_NAMES), EXAMPLE).toFixed();

  it('computes like a French spreadsheet', () => {
    expect(run('2 + 3 * 4')).toBe('14');
    expect(run('SALAIRE_BASE * 7,5 / 100')).toBe('4500');
    expect(run('SI(ANCIENNETE >= 5 ; SALAIRE_BASE * 10 / 100 ; 0)')).toBe('6000');
    expect(run('min(BRUT ; 50000) - MAX(1; 2)')).toBe('49998');
    expect(run('ARRONDI(10 / 3 ; 2)')).toBe('3.33');
    expect(run('-(2 - 5)')).toBe('3');
    expect(run('SI(HS50 = 0 ; 0 ; 60 / HS50)')).toBe('10');
  });

  it.each([
    ['SALAIRE_BAS * 2', 'unknown_variable', 0],
    ['1 / 0', 'division_by_zero', 2],
    ['2 +', 'unexpected_end', 3],
    ['SOMME(1 ; 2)', 'unknown_function', 0],
    ['MIN()', null, null],
    ['process.exit()', null, null],
    ['constructor', 'unknown_variable', 0],
  ])('says what is wrong in %s', (text, code, position) => {
    try {
      run(text);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(FormulaError);
      if (code) expect(error).toMatchObject({ code, position });
    }
  });

  it('never throws anything but its own error', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (text) => {
        try {
          run(text);
        } catch (error) {
          expect(error).toBeInstanceOf(FormulaError);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('accepts every formula of the standard rubriques', () => {
    for (const { formula } of DEFAULT_RUBRIQUES) if (formula) run(formula);
  });
});

const day = (date: string, over: Partial<DayRecord> = {}): DayRecord => ({
  date,
  missingPunch: false,
  workedHours: EIGHT,
  overtime50: D('0'),
  overtime75: D('0'),
  overtime100: D('0'),
  absenceHours: D('0'),
  ...over,
});
const month = (
  records: DayRecord[] = [],
  leaves: Leave[] = [],
  employment = { from: '2020-01-01', to: null as string | null },
) => countMonth(MONTH, employment, EIGHT, RULES, leaves, records);

describe('working time', () => {
  it('pays a full month when nothing was recorded', () => {
    const time = month();
    // January 2027 has 21 days from Sunday to Thursday, one of them a holiday.
    expect(amounts([time.presence, time.paidDays, time.attendedDays])).toEqual([
      '1.00',
      '21.00',
      '20.00',
    ]);
    expect(EIGHT.toFixed()).toBe('8');
  });

  it('takes off absences and unpaid leave, not paid leave', () => {
    const absent = day('2027-01-04', { workedHours: D('0'), absenceHours: EIGHT });
    expect(month([absent]).paidDays.toFixed()).toBe('20');
    const week = { from: '2027-01-17', to: '2027-01-21' };
    expect(month([], [{ kind: 'ANNUAL', ...week }]).paidDays.toFixed()).toBe('21');
    expect(month([], [{ kind: 'SICK', ...week }]).paidDays.toFixed()).toBe('16');
    expect(month([], [{ kind: 'SICK', ...week }]).leaveDays.toFixed()).toBe('5');
  });

  it('counts the part of the month spent in the company', () => {
    const time = month([], [], { from: '2027-01-17', to: null });
    // 17 to 31 January: 11 working days out of 21.
    expect(time.presence.toFixed(4)).toBe('0.5238');
    expect(time.paidDays.toFixed()).toBe('11');
  });
});

const item = (over: Partial<AppliedRubrique> & { code: string }): AppliedRubrique => ({
  payItemId: `item-${over.code}`,
  labelFr: over.code,
  labelAr: null,
  kind: 'EARNING',
  method: 'FIXED',
  value: null,
  rate: null,
  units: null,
  formula: null,
  isContributory: true,
  irgRule: 'MONTHLY',
  automatic: false,
  position: Number(over.code),
  ...over,
});
const standard = DEFAULT_RUBRIQUES.filter((r) => r.appliesToAll).map((r) =>
  item({
    ...r,
    labelAr: r.labelAr,
    value: null,
    rate: r.rate ? D(r.rate) : null,
    formula: r.formula ?? null,
    automatic: true,
  }),
);
const facts = (over: Partial<SlipFacts> = {}): SlipFacts => ({
  ruleset,
  fund: 'CNAS',
  irgCategory: 'STANDARD',
  baseSalary: D('60000'),
  monthlyHours: D('173.33'),
  dailyHours: EIGHT,
  minimumApplies: true,
  seniorityYears: 6,
  children: 2,
  time: month(),
  rubriques: standard,
  commissions: D('0'),
  advances: [],
  ...over,
});
const line = (slip: ReturnType<typeof buildSlip>, code: string) =>
  slip.lines.find((l) => l.code === code)?.amount.toFixed(2);

describe('a payslip', () => {
  it('gives the example of the specification, and shows only useful lines', () => {
    const slip = buildSlip(facts());
    expect(slip.result.net.toFixed(2)).toBe('47558.00');
    expect(slip.lines.map((l) => `${l.kind}:${l.code}`)).toEqual([
      'EARNING:100',
      'DEDUCTION:CNAS',
      'DEDUCTION:IRG',
      'EMPLOYER_CHARGE:CNAS',
    ]);
    expect(slip.issues).toEqual([]);
  });

  it('pays overtime and takes off absences at the hourly rate', () => {
    const time = month([
      day('2027-01-04', { workedHours: D('0'), absenceHours: EIGHT }),
      day('2027-01-05', { workedHours: D('10'), overtime50: D('2') }),
    ]);
    const slip = buildSlip(facts({ time }));
    // 60000 / 173.33 = 346.1605
    expect([line(slip, '110'), line(slip, '120')]).toEqual(['-2769.28', '1038.48']);
  });

  it('takes the month off for somebody absent all the time, never more', () => {
    const all = Array.from({ length: 31 }, (_, i) =>
      day(`2027-01-${String(i + 1).padStart(2, '0')}`, {
        workedHours: D('0'),
        absenceHours: EIGHT,
      }),
    );
    const slip = buildSlip(facts({ time: month(all) }));
    expect(slip.result.gross.isNeg()).toBe(false);
    expect(slip.result.net.isNeg()).toBe(false);
  });

  it('reports a formula that fails, instead of paying a wrong amount', () => {
    const broken = item({ code: '900', method: 'FORMULA', formula: 'BRUT / (HS50 - HS50)' });
    const slip = buildSlip(facts({ rubriques: [...standard, broken] }));
    expect(slip.issues).toEqual([
      {
        severity: 'BLOCKING',
        code: 'formula_error',
        params: { rubrique: '900', reason: 'division_by_zero' },
      },
    ]);
  });

  it('pays commissions with the salary, or says that they stay due', () => {
    const owed = { commissions: D('8500') };
    const paid = buildSlip(facts(owed));
    expect(line(paid, '240')).toBe('8500.00');
    expect(paid.paysCommissions).toBe(true);
    const left = buildSlip(
      facts({ ...owed, rubriques: standard.filter(({ code }) => code !== '240') }),
    );
    expect(left.paysCommissions).toBe(false);
    expect(left.variables.COMMISSIONS).toBe('0.0000');
    expect(left.issues).toEqual([
      { severity: 'WARNING', code: 'commissions_unpaid', params: { amount: '8500.0000' } },
    ]);
  });

  it('never takes more than the net for an advance', () => {
    const slip = buildSlip(facts({ advances: [{ id: 'a', amount: D('90000') }] }));
    expect(slip.result.net.toFixed(2)).toBe('0.00');
    expect(line(slip, 'AVANCE')).toBe('47558.00');
    expect(slip.issues.map((i) => i.code)).toEqual(['advance_reduced']);
  });

  it('warns below the legal minimum, except for part-time work', () => {
    const low = { baseSalary: D('20000') };
    expect(buildSlip(facts(low)).issues.map((i) => i.code)).toEqual(['below_minimum_wage']);
    expect(buildSlip(facts({ ...low, minimumApplies: false })).issues).toEqual([]);
  });

  it('always adds up', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 20_000_00, max: 900_000_00 }),
        fc.integer({ min: 0, max: 50_000_00 }),
        fc.constantFrom('CNAS' as const, 'CACOBATPH' as const),
        fc.constantFrom('MONTHLY' as const, 'OCCASIONAL' as const, 'BACK_PAY' as const),
        (base, extra, fund, irgRule) => {
          const slip = buildSlip(
            facts({
              fund,
              baseSalary: D(`${base}`).div(100),
              rubriques: [
                ...standard,
                item({ code: '900', value: D(`${extra}`).div(100), irgRule }),
              ],
            }),
          );
          const of = (kind: string) =>
            slip.lines
              .filter((l) => l.kind === kind)
              .reduce((total, l) => total.plus(l.amount), D('0'));
          expect(toAmount(of('EARNING').minus(of('DEDUCTION')))).toBe(toAmount(slip.result.net));
          expect(toAmount(of('EMPLOYER_CHARGE'))).toBe(toAmount(slip.result.employerContributions));
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('a correction', () => {
  const before = figuresOf(buildSlip(facts()));
  const after = figuresOf(
    buildSlip(facts({ rubriques: [...standard, item({ code: '210', value: D('6000') })] })),
  );

  it('holds the difference, and the month adds up to the new payslip', () => {
    const change = difference(after, before);
    expect(change?.figures.grossSalary.toFixed()).toBe('6000');
    if (!change) return;
    const total = addUp([before, change]);
    for (const [key, value] of Object.entries(after.figures)) {
      expect([key, total.figures[key as keyof typeof total.figures].toFixed()]).toEqual([
        key,
        value.toFixed(),
      ]);
    }
    expect(difference(after, total)).toBeNull();
  });

  it('cancels a payslip that should not have been', () => {
    const change = difference(NOTHING, before);
    expect(change?.figures.netPay.toFixed()).toBe('-47558');
    expect(change && addUp([before, change]).figures.netPay.toFixed()).toBe('0');
  });
});

describe('advances', () => {
  const advance = {
    id: 'a',
    grantedOn: '2027-01-10',
    amount: D('10000'),
    instalments: 3,
    recovered: D('0'),
  };
  it('are taken in equal parts, with the last centimes at the end', () => {
    expect(advancesDue('2026-12', [advance])).toEqual([]);
    const taken: string[] = [];
    let recovered = D('0');
    for (const m of ['2027-01', '2027-02', '2027-03', '2027-04']) {
      const [due] = advancesDue(m, [{ ...advance, recovered }]);
      if (due) taken.push(due.amount.toFixed(2));
      recovered = recovered.plus(due?.amount ?? 0);
    }
    expect(taken).toEqual(['3333.33', '3333.33', '3333.34']);
  });
});

describe('leave', () => {
  it('earns 2.5 days a month from July to June', () => {
    const b = leaveBalance('2027-01-31', '2020-03-01', null, D('2.5'), [
      { from: '2026-08-01', to: '2026-08-15' },
      { from: '2025-08-01', to: '2025-08-30' },
    ]);
    // 12 months of the last year and 7 of this one, less 15 days since July.
    expect(amounts([b.earned, b.taken, b.left])).toEqual(['47.50', '15.00', '32.50']);
  });
  it('starts on the day of hiring', () => {
    expect(leaveBalance('2027-01-31', '2027-01-20', null, D('2.5'), []).earned.toFixed()).toBe('0');
    expect(leaveBalance('2027-01-31', '2027-01-10', null, D('2.5'), []).earned.toFixed()).toBe(
      '2.5',
    );
  });
});

describe('attendance files', () => {
  const person = (id: string, badge: string, over: Partial<ClockedEmployee> = {}) => ({
    id,
    badge,
    employment: { from: '2020-01-01', to: null },
    dailyHours: EIGHT,
    leaves: [],
    correctedDays: new Set<string>(),
    ...over,
  });
  const staff = [person('amel', '101'), person('karim', '102'), person('nadia', '103')];
  const read = (text: string, people: readonly ClockedEmployee[] = staff) => {
    const layout = guessLayout(text, new Set(people.map((p) => p.badge)));
    return { layout, ...readAttendance(text, layout, MONTH, people, RULES) };
  };

  it('reads the export of a fingerprint clock', () => {
    const file = read(
      [
        '\uFEFFNo;Nom;ID;Date/Time;Statut',
        '1;AMEL B;00101;03/01/2027 08:02:11;C/In',
        '2;AMEL B;00101;03/01/2027 08:02:40;C/In',
        '3;AMEL B;00101;03/01/2027 17:05:00;C/Out',
        '4;KARIM Z;00102;03/01/2027 08:00:00;C/In',
        '5;AMEL B;00101;04/01/2027 08:00:00;C/In',
        '6;AMEL B;00101;04/01/2027 20:00:00;C/Out',
        '7;KARIM Z;00102;05/01/2027 08:00:00;C/In',
        '8;KARIM Z;00102;05/01/2027 15:00:00;C/Out',
        '9;INCONNU;00999;05/01/2027 15:00:00;C/Out',
        '10;AMEL B;00101;31/12/2026 08:00:00;C/In',
        '11;AMEL B;00101;pas une date;C/In',
      ].join('\r\n'),
    );
    expect(file.layout).toEqual({
      kind: 'PUNCHES',
      delimiter: ';',
      hasHeader: true,
      dateOrder: 'DMY',
      columns: { badge: 2, date: 3, time: null, timeOut: null },
    });
    expect(file.period).toEqual({ from: '2027-01-03', to: '2027-01-05' });
    const seen = file.days.map((d) => [
      d.employeeId,
      d.date.slice(8),
      d.checkIn,
      d.checkOut,
      ...[d.workedHours, d.overtime50, d.absenceHours].map((v) => v.toFixed(2)),
    ]);
    expect(seen).toEqual([
      // Three minutes too many are within the tolerance.
      ['amel', '03', '08:02', '17:05', '8.00', '0.00', '0.00'],
      ['amel', '04', '08:00', '20:00', '11.00', '3.00', '0.00'],
      ['amel', '05', null, null, '0.00', '0.00', '8.00'],
      ['karim', '03', '08:00', null, '8.00', '0.00', '0.00'],
      ['karim', '04', null, null, '0.00', '0.00', '8.00'],
      ['karim', '05', '08:00', '15:00', '6.00', '0.00', '2.00'],
    ]);
    expect(file.days.filter((d) => d.missingPunch).map((d) => d.employeeId)).toEqual(['karim']);
    expect(file.rejections.map((r) => [r.line, r.code])).toEqual([
      [10, 'UNKNOWN_BADGE'],
      [11, 'OUT_OF_PERIOD'],
      [12, 'BAD_DATE'],
    ]);
    // Nobody is marked absent because a file does not name them.
    expect(file.silent).toEqual(['nadia']);
  });

  it('reads one line per day, night shifts included', () => {
    const file = read(
      'badge,date,entree,sortie\n101,2027-01-03,21:00,05:00\n102,2027-01-03,08:00,\n101,2027-01-04,25:00,08:00',
    );
    expect(file.layout).toMatchObject({ kind: 'DAYS', dateOrder: 'YMD', delimiter: ',' });
    expect(file.days[0]).toMatchObject({ checkIn: '21:00', endsNextDay: true });
    expect(file.days[0]?.workedHours.toFixed()).toBe('7');
    expect(file.rejections.map((r) => r.code)).toEqual(['BAD_TIME']);
  });

  it('pays work on a rest day or a holiday as overtime, and respects corrections', () => {
    const file = read(
      '101;2027-01-02;08:00\n101;2027-01-02;12:00\n101;2027-01-12;08:00\n101;2027-01-12;12:00\n101;2027-01-03;08:00',
      [person('amel', '101', { correctedDays: new Set(['2027-01-03']) })],
    );
    expect(file.layout.hasHeader).toBe(false);
    const extra = file.days.filter((d) => !d.overtime100.isZero()).map((d) => d.date);
    expect(extra).toEqual(['2027-01-02', '2027-01-12']);
    expect(file.days.some((d) => d.date === '2027-01-03')).toBe(false);
    expect(file.rejections.map((r) => r.code)).toEqual(['KEPT_CORRECTION']);
  });

  it('knows the usual ways to write a time', () => {
    expect(
      ['8:05', '08h05', '08:05:59', '8:05 PM', '12:10 am', '24:00', '8'].map(readTime),
    ).toEqual(['08:05', '08:05', '08:05', '20:05', '00:10', null, null]);
  });

  it('survives any text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (text) => void read(text)),
      { numRuns: 300 },
    );
  });
});

describe('annual declarations', () => {
  const worker: DasWorker = {
    socialSecurityNo: '850116012345',
    lastName: 'Benyoucef',
    firstName: 'Amélie',
    birthDate: '1985-02-07',
    birthDatePresumed: false,
    birthPlace: 'Sétif',
    sex: 'F',
    maritalStatus: 'MARRIED',
    nationalityCode: '004',
    nationalId: '109850000000000001',
    birthCertificateNo: '00125',
    fatherFirstName: 'Omar',
    motherLastName: 'Haddad',
    motherFirstName: 'Zohra',
    address: '12 rue des Frères Test, Cité 1',
    city: 'Alger',
    postalCode: '16000',
    phone: '0550 00 00 00',
    email: null,
    bankName: 'BNA',
    rib: '00100000000000000000',
    ccpAccount: null,
    jobTitle: 'Chef de dépôt',
    hiredOn: '2026-02-01',
    leftOn: null,
    quarters: ['1', '2', '3', '4'].map((q) => ({ days: D('65.5'), amount: D(`18000${q}.25`) })),
  };
  const employer = {
    cnasEmployerNumber: '1612345678',
    cnasPaymentCentre: '16001',
    cacobatphNumber: '16A00123',
    legalName: 'SARL Négoce d’Essai',
    tradeName: null,
    address: '1 rue Didouche Mourad, Alger',
  };
  const input = { year: 2026, complementary: false, employer, workers: [worker, worker] };

  it('writes the two CNAS files with the widths of the guide', () => {
    const [head, detail] = cnasDas(input);
    expect([head?.name, detail?.name]).toEqual(['D26E1612345678.TXT', 'D26S1612345678.TXT']);
    const header = head?.text.replace('\r\n', '') ?? '';
    expect(header).toHaveLength(10 + 1 + 4 + 5 + 30 + 30 + 50 + 16 * 5 + 6);
    expect(header.slice(0, 50)).toBe("1612345678N202616001SARL NEGOCE D'ESSAI           ");
    expect(header.slice(-22)).toBe('0000000144002200' + '000002');
    const lines = detail?.text.trimEnd().split('\r\n') ?? [];
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveLength(10 + 4 + 6 + 12 + 25 + 25 + 8 + 14 * 4 + 12 + 8 + 8 + 20);
    expect(lines[0]).toContain('850116012345BENYOUCEF');
    expect(lines[0]).toContain('07021985066J0018000125066J0018000225');
    expect(lines[1]?.slice(14, 20)).toBe('000002');
  });

  it('writes the CACOBATPH file with 31 fields a worker', () => {
    const file = cacobatphDas(input);
    expect(file.name).toBe('16A00123_DAS_2026.txt');
    const [version, header, first] = file.text.split('\r\n');
    expect(version).toBe('DAS CACOBATPH VER 3.0;');
    expect(header).toBe('16A00123;2026;1;1440022.00;2;');
    const fields = first?.split(';') ?? [];
    expect(fields).toHaveLength(32);
    expect(fields.slice(0, 6)).toEqual([
      '850116012345',
      'BENYOUCEF',
      'AMELIE',
      'M',
      '07/02/1985',
      'SETIF',
    ]);
    expect(fields.slice(16, 21)).toEqual(['720011.00', '262', 'J', '01/02/2026', 'E']);
    expect(first?.endsWith(';')).toBe(true);
  });

  it('says what the fund would refuse', () => {
    const bare = { ...worker, socialSecurityNo: null, city: null, motherLastName: null };
    expect(missingOnWorker(bare, 'CNAS')).toEqual([
      { field: 'socialSecurityNo', severity: 'BLOCKING' },
    ]);
    expect(missingOnWorker(bare, 'CACOBATPH')).toEqual([
      { field: 'socialSecurityNo', severity: 'BLOCKING' },
      { field: 'city', severity: 'BLOCKING' },
      { field: 'motherLastName', severity: 'WARNING' },
    ]);
  });

  it('cannot carry a formula into a spreadsheet', () => {
    expect(csv('a.csv', [['=1+1', '-5.00', 'a;b']]).text).toBe('\uFEFF\'=1+1;-5.00;"a;b"\r\n');
    expect(plain('Œuvre d’été\n№')).toBe("OEUVRE D'ETE");
  });
});
