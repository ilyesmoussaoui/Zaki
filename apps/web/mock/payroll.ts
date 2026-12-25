import { api } from '@zaki/contracts';
import {
  amountInWordsFr,
  computeSlip,
  D,
  Decimal,
  payrollTaxes,
  roundMoney,
  sum,
} from '@zaki/fiscal-engine';
import { MockProblem, route } from '@zaki/ui/testing';
import { omit } from '@zaki/ui';
import { lastDayOf, monthsOf, shiftMonth, weekdayOf } from '../src/shared/calendar.js';
import { type Answer, found, matches, nothing, page, uuid, type MockArea } from './kit.js';
import { tryFormula } from './payroll-formula.js';
import { SAMPLE_RULESET } from './payroll-ruleset.js';
import { at, day, TODAY } from './world.js';

/** The staff of the sample company. Every name, number and salary is invented. */

const NOW = TODAY.slice(0, 7);
const YEAR = TODAY.slice(0, 4);
const ZERO = D('0');
const wire = (value: Decimal) => value.toFixed(4);
const last = <Item>(items: readonly Item[]) => items[items.length - 1];

interface Person extends api.Employee {
  absent: number;
  odd: number;
  late: number;
  overtime: number;
}
/** Numbers the people of one opening of the sample company. */
let count = 0;
const contractOf = (
  startsOn: string,
  baseSalary: string,
  extra: Partial<api.Employee['contracts'][number]> = {},
): api.Employee['contracts'][number] => ({
  id: uuid(),
  type: 'CDI',
  startsOn,
  endsOn: null,
  trialEndsOn: null,
  baseSalary,
  monthlyHours: '173.3300',
  classification: null,
  ...extra,
});

interface Seed {
  ar: [string, string];
  job: string;
  department: string;
  hired: string;
  salary: string;
  sex?: 'M' | 'F';
  children?: number;
  absent?: number;
  odd?: number;
  late?: number;
  overtime?: number;
  contract?: Partial<api.Employee['contracts'][number]>;
  extra?: Partial<api.Employee>;
}
function person(lastName: string, firstName: string, seed: Seed): Person {
  count += 1;
  const serial = String(count).padStart(2, '0');
  const birth = `${1972 + ((count * 5) % 28)}-${String((count % 12) + 1).padStart(2, '0')}-1${count % 10}`;
  const contract = contractOf(seed.hired, seed.salary, seed.contract);
  return {
    id: uuid(),
    code: `E${String(count).padStart(4, '0')}`,
    lastName,
    firstName,
    lastNameAr: seed.ar[0],
    firstNameAr: seed.ar[1],
    jobTitle: seed.job,
    department: seed.department,
    contributionFund: 'CNAS',
    contractType: contract.type,
    hiredOn: seed.hired,
    leftOn: null,
    contractEndsOn: contract.endsOn,
    baseSalary: seed.salary,
    missing: [],
    birthDate: birth,
    birthDatePresumed: false,
    birthPlace: 'Alger',
    sex: seed.sex ?? 'M',
    nationalityCode: '012',
    nationalId: `1${birth.slice(1, 4)}0016${serial}00${serial}00${serial}`,
    birthCertificateNo: null,
    fatherFirstName: null,
    motherLastName: null,
    motherFirstName: null,
    socialSecurityNo: `${birth.slice(2, 4)}16${serial}00${serial}${serial}`,
    maritalStatus: seed.children ? 'MARRIED' : 'SINGLE',
    dependentChildren: seed.children ?? 0,
    address: 'Cité des Orangers, bâtiment 4',
    city: 'Dar El Beïda',
    postalCode: '16033',
    phone: `0550 40 ${serial} ${serial}`,
    email: null,
    bankName: count % 3 ? 'BNA' : null,
    rib: count % 3 ? `0010061403000045${serial}${serial}` : null,
    ccpAccount: count % 3 ? null : `00123${serial}7 ${serial}`,
    irgReducedRegime: false,
    biometricId: String(count),
    leaveReason: null,
    contracts: [contract],
    rubriques: [],
    advances: [],
    leaveBalance: {
      from: `${Number(YEAR) - (TODAY.slice(5) < '07-01' ? 1 : 0)}-07-01`,
      to: `${Number(YEAR) + (TODAY.slice(5) < '07-01' ? 0 : 1)}-06-30`,
      earned: '15.0000',
      taken: String((count * 3) % 9),
      left: String(15 - ((count * 3) % 9)),
    },
    version: 1,
    absent: seed.absent ?? 0,
    odd: seed.odd ?? 0,
    late: seed.late ?? 0,
    overtime: seed.overtime ?? 0,
    ...seed.extra,
  };
}

const rubrique = (
  code: string,
  labelFr: string,
  labelAr: string,
  extra: Partial<api.Rubrique> = {},
): api.Rubrique => ({
  id: uuid(),
  code,
  labelFr,
  labelAr,
  kind: 'EARNING',
  method: 'FIXED',
  value: null,
  rate: null,
  formula: null,
  isContributory: true,
  irgRule: 'MONTHLY',
  appliesToAll: false,
  glAccountCode: '631',
  position: Number(code),
  assigned: 0,
  archivedAt: null,
  version: 1,
  ...extra,
});

const VARIABLES = (
  [
    ['SALAIRE_BASE', 'Salaire de base du contrat', 'الأجر القاعدي في العقد', '60000'],
    ['TAUX_HORAIRE', 'Salaire de base d’une heure', 'أجر الساعة', '346.1605'],
    ['TAUX_JOUR', 'Salaire de base d’un jour', 'أجر اليوم', '2769.2309'],
    ['HEURES_MOIS', 'Heures mensuelles du contrat', 'ساعات العمل الشهرية في العقد', '173.33'],
    [
      'PRESENCE',
      'Part du mois passée dans l’entreprise (1 = mois entier)',
      'نسبة الشهر المقضية في المؤسسة (1 = شهر كامل)',
      '1',
    ],
    [
      'JOURS_PRESENCE',
      'Jours de présence réelle, sans congés ni jours fériés',
      'أيام الحضور الفعلي دون العطل والأعياد',
      '20',
    ],
    ['HEURES_ABSENCE', 'Heures d’absence non payées', 'ساعات الغياب غير المدفوعة', '8'],
    ['HS50', 'Heures supplémentaires à 50 %', 'الساعات الإضافية بنسبة 50 %', '6'],
    ['HS75', 'Heures supplémentaires à 75 %', 'الساعات الإضافية بنسبة 75 %', '2'],
    ['HS100', 'Heures supplémentaires à 100 %', 'الساعات الإضافية بنسبة 100 %', '4'],
    ['ANCIENNETE', 'Années entières d’ancienneté', 'سنوات الأقدمية الكاملة', '6'],
    ['ENFANTS', 'Enfants à charge', 'الأطفال المكفولون', '2'],
    [
      'COMMISSIONS',
      'Commissions arrêtées et pas encore payées',
      'العمولات المقفلة غير المدفوعة',
      '8500',
    ],
    [
      'BRUT',
      'Total des gains des rubriques précédentes',
      'مجموع المكاسب في العناصر السابقة',
      '66000',
    ],
    ['VALEUR', 'Valeur de la rubrique pour cet employé', 'قيمة العنصر لهذا الموظف', '1500'],
    ['QUANTITE', 'Quantité saisie pour cet employé', 'الكمية المدخلة لهذا الموظف', '1'],
  ] as const
).map(([name, fr, ar, example]) => ({ name, fr, ar, example: D(example).toFixed(4) }));
const EXAMPLE = Object.fromEntries(VARIABLES.map(({ name, example }) => [name, example]));

/** What the sample clock knows about one day. The same day always gives the same answer. */
interface Correction {
  kind: 'PRESENT' | 'ABSENT';
  checkIn: string | null;
  checkOut: string | null;
  hours: Decimal;
  reason: string | null;
}

export const payroll: MockArea = () => {
  count = 0;
  const RUBRIQUES: api.Rubrique[] = [
    rubrique('100', 'Salaire de base', 'الأجر القاعدي', {
      method: 'RATE_OF_BASE',
      formula: 'SALAIRE_BASE * PRESENCE',
      rate: '100.0000',
      appliesToAll: true,
    }),
    rubrique('110', 'Absences', 'الغيابات', {
      method: 'UNITS_TIMES_RATE',
      formula: '-MIN(HEURES_ABSENCE ; HEURES_MOIS * PRESENCE)',
      appliesToAll: true,
    }),
    rubrique('120', 'Heures supplémentaires 50 %', 'الساعات الإضافية 50 %', {
      method: 'UNITS_TIMES_RATE',
      formula: 'HS50',
      rate: '150.0000',
      appliesToAll: true,
    }),
    rubrique('200', 'Indemnité d’expérience (IEP)', 'تعويض الخبرة المهنية', {
      method: 'RATE_OF_BASE',
      formula: 'SALAIRE_BASE * PRESENCE * ANCIENNETE',
      rate: '1.0000',
    }),
    rubrique('210', 'Prime de rendement mensuelle', 'منحة المردودية الشهرية', {
      method: 'RATE_OF_BASE',
      formula: 'SALAIRE_BASE * PRESENCE',
      rate: '10.0000',
    }),
    rubrique('215', 'Prime de responsabilité', 'منحة المسؤولية', {
      method: 'FORMULA',
      formula: 'VALEUR * PRESENCE',
    }),
    rubrique('220', 'Prime trimestrielle ou annuelle', 'منحة فصلية أو سنوية', {
      irgRule: 'OCCASIONAL',
    }),
    rubrique('230', 'Rappel de salaire', 'مستحقات أجر سابقة', { irgRule: 'BACK_PAY' }),
    rubrique('240', 'Commissions sur encaissements', 'عمولات على التحصيلات', {
      method: 'FORMULA',
      formula: 'COMMISSIONS',
      appliesToAll: true,
    }),
    rubrique('300', 'Indemnité de panier', 'تعويض الوجبة', {
      method: 'UNITS_TIMES_RATE',
      formula: 'JOURS_PRESENCE',
      value: '400.0000',
      isContributory: false,
      appliesToAll: true,
    }),
    rubrique('310', 'Indemnité de transport', 'تعويض النقل', {
      method: 'UNITS_TIMES_RATE',
      formula: 'JOURS_PRESENCE',
      value: '150.0000',
      isContributory: false,
      appliesToAll: true,
    }),
    rubrique('510', 'Mutuelle', 'التعاضدية', {
      kind: 'DEDUCTION',
      isContributory: false,
      irgRule: 'NONE',
      glAccountCode: '432',
    }),
  ];
  const byCode = (code: string) => found(RUBRIQUES.find((item) => item.code === code));

  const PEOPLE: Person[] = [
    person('Benmoussa', 'Salim', {
      ar: ['بن موسى', 'سليم'],
      job: 'Responsable commercial',
      department: 'Ventes',
      hired: '2016-03-01',
      salary: '95000.0000',
      children: 3,
    }),
    person('Khelifi', 'Lynda', {
      ar: ['خليفي', 'ليندة'],
      job: 'Comptable',
      department: 'Administration',
      hired: '2019-09-15',
      salary: '72000.0000',
      sex: 'F',
      children: 1,
    }),
    person('Ait Kaci', 'Mourad', {
      ar: ['آيت قاسي', 'مراد'],
      job: 'Chef de dépôt',
      department: 'Dépôt',
      hired: '2018-01-08',
      salary: '68000.0000',
      children: 2,
      overtime: 6,
    }),
    person('Zerrouki', 'Hakim', {
      ar: ['زروقي', 'حكيم'],
      job: 'Chauffeur livreur',
      department: 'Livraison',
      hired: '2021-05-02',
      salary: '45000.0000',
      children: 2,
      overtime: 9,
      odd: 2,
    }),
    person('Belaïd', 'Nassim', {
      ar: ['بلعيد', 'نسيم'],
      job: 'Chauffeur livreur',
      department: 'Livraison',
      hired: '2023-02-12',
      salary: '43000.0000',
      absent: 1,
    }),
    person('Saadi', 'Amel', {
      ar: ['سعدي', 'أمال'],
      job: 'Caissière',
      department: 'Administration',
      hired: '2022-11-01',
      salary: '41000.0000',
      sex: 'F',
      late: 1,
    }),
    person('Guerfi', 'Toufik', {
      ar: ['قرفي', 'توفيق'],
      job: 'Magasinier',
      department: 'Dépôt',
      hired: '2020-06-14',
      salary: '38000.0000',
      children: 4,
    }),
    person('Meziane', 'Rachid', {
      ar: ['مزيان', 'رشيد'],
      job: 'Cariste',
      department: 'Dépôt',
      hired: '2024-04-01',
      salary: '36500.0000',
      absent: 2,
    }),
    person('Hamdi', 'Sofiane', {
      ar: ['حمدي', 'سفيان'],
      job: 'Manutentionnaire',
      department: 'Dépôt',
      hired: day(-160),
      salary: '31000.0000',
      odd: 1,
      contract: { type: 'CDD', endsOn: day(38), trialEndsOn: null },
      extra: { socialSecurityNo: null, missing: ['socialSecurityNo'] },
    }),
    person('Larbi', 'Ines', {
      ar: ['العربي', 'إيناس'],
      job: 'Commerciale',
      department: 'Ventes',
      hired: '2022-02-20',
      salary: '52000.0000',
      sex: 'F',
    }),
    person('Bouzidi', 'Farid', {
      ar: ['بوزيدي', 'فريد'],
      job: 'Agent de sécurité',
      department: 'Dépôt',
      hired: '2017-10-10',
      salary: '34000.0000',
      children: 3,
    }),
    person('Tahar', 'Wassila', {
      ar: ['طاهر', 'وسيلة'],
      job: 'Assistante de facturation',
      department: 'Administration',
      hired: '2025-01-05',
      salary: '40000.0000',
      sex: 'F',
      extra: { rib: null, bankName: null, ccpAccount: null },
    }),
  ];
  const assign = (index: number, code: string, extra: Partial<api.EmployeeRubrique> = {}) => {
    const item = byCode(code);
    const who = PEOPLE[index];
    who?.rubriques.push({
      id: uuid(),
      payItemId: item.id,
      code,
      labelFr: item.labelFr,
      labelAr: item.labelAr,
      value: null,
      rate: null,
      units: null,
      validFrom: who.hiredOn,
      validTo: null,
      ...extra,
    });
    item.assigned += 1;
  };
  PEOPLE.forEach((_, index) => {
    if (index !== 8) assign(index, '200');
  });
  [0, 2, 9].forEach((index) => {
    assign(index, '210');
  });
  assign(0, '215', { value: '12000.0000' });
  assign(2, '215', { value: '6000.0000' });
  assign(1, '510', { value: '800.0000' });
  assign(9, '220', {
    value: '25000.0000',
    validFrom: `${NOW}-01`,
    validTo: lastDayOf(NOW),
  });
  PEOPLE[3]?.advances.push({
    id: uuid(),
    employeeId: PEOPLE[3].id,
    grantedOn: `${NOW}-04`,
    amount: '30000.0000',
    instalments: 3,
    recovered: '0.0000',
    remaining: '30000.0000',
    note: 'Rentrée scolaire',
    cancelledAt: null,
  });
  const people = (id: string) => found(PEOPLE.find((item) => item.id === id));
  const fullName = (who: Person) => `${who.lastName} ${who.firstName}`;
  const arabicName = (who: Person) =>
    who.lastNameAr && who.firstNameAr ? `${who.lastNameAr} ${who.firstNameAr}` : null;

  // Attendance ------------------------------------------------------------------------

  const settings: api.PayrollSettings = {
    restDays: [5, 6],
    breakMinutes: 60,
    lateToleranceMinutes: 10,
    overtimeWeekday: 50,
    overtimeNight: 75,
    overtimeRestDay: 100,
    holidays: ['01-01', '01-12', '05-01', '07-05', '11-01'].map((date) => `${YEAR}-${date}`),
    cnasEmployerNumber: '1641209874',
    cnasPaymentCentre: '16200',
    cacobatphNumber: null,
    version: 1,
  };
  const COMPANY = uuid();
  let companyVersion = 1;
  const corrections = new Map<string, Correction>();
  const LEAVES: api.LeaveRequest[] = [];
  const ask = (
    index: number,
    kind: api.LeaveRequest['kind'],
    status: api.LeaveRequest['status'],
    from: number,
    days: number,
    note: string | null = null,
  ) => {
    const who = PEOPLE[index];
    if (!who) return;
    LEAVES.push({
      id: uuid(),
      employeeId: who.id,
      employeeName: fullName(who),
      kind,
      status,
      startsOn: day(from),
      endsOn: day(from + days - 1),
      days: String(days),
      note,
      version: 1,
    });
  };
  ask(6, 'ANNUAL', 'REQUESTED', 11, 14, 'Voyage familial');
  ask(5, 'EXCEPTIONAL', 'REQUESTED', 4, 3, 'Mariage');
  ask(1, 'ANNUAL', 'APPROVED', -16, 5);
  ask(10, 'SICK', 'APPROVED', -9, 3, 'Certificat remis');
  ask(4, 'ANNUAL', 'REFUSED', -2, 10);

  const daysOf = (period: string): string[] =>
    Array.from(
      { length: Number(lastDayOf(period).slice(8)) },
      (_, index) => `${period}-${String(index + 1).padStart(2, '0')}`,
    );
  const isRest = (date: string) => settings.restDays.includes(weekdayOf(date));
  const isOff = (date: string) => isRest(date) || settings.holidays.includes(date);

  function dayOf(who: Person, date: string): api.AttendanceDay {
    const blank: api.AttendanceDay = {
      date,
      nature: 'WORK',
      leaveKind: null,
      checkIn: null,
      checkOut: null,
      workedHours: '0.0000',
      overtime50: '0.0000',
      overtime75: '0.0000',
      overtime100: '0.0000',
      absenceHours: '0.0000',
      absenceReason: null,
      anomaly: null,
      corrected: false,
      recorded: false,
    };
    if (date < who.hiredOn || (who.leftOn !== null && date > who.leftOn))
      return { ...blank, nature: 'NOT_EMPLOYED' };
    const leave = LEAVES.find(
      (item) =>
        item.employeeId === who.id &&
        item.status === 'APPROVED' &&
        item.startsOn <= date &&
        date <= item.endsOn,
    );
    const nature = leave
      ? 'LEAVE'
      : settings.holidays.includes(date)
        ? 'HOLIDAY'
        : isRest(date)
          ? 'REST'
          : 'WORK';
    const fixed = corrections.get(`${who.id} ${date}`);
    if (fixed) {
      const present = fixed.kind === 'PRESENT';
      const extra = present ? Decimal.max(ZERO, fixed.hours.minus(8)) : ZERO;
      const short = present ? Decimal.max(ZERO, D('8').minus(fixed.hours)) : fixed.hours;
      return {
        ...blank,
        nature,
        checkIn: fixed.checkIn,
        checkOut: fixed.checkOut,
        workedHours: wire(present ? fixed.hours : D('8').minus(fixed.hours)),
        overtime50: wire(extra),
        absenceHours: wire(short.lt('0.17') ? ZERO : short),
        absenceReason: fixed.reason,
        corrected: true,
        recorded: true,
      };
    }
    const base = { ...blank, nature, leaveKind: leave?.kind ?? null } as const;
    if (nature !== 'WORK' || date >= TODAY) return base;
    const worked = daysOf(date.slice(0, 7)).filter((other) => !isOff(other));
    const place = worked.indexOf(date);
    const seed = Number(who.code.slice(1));
    const pick = (salt: number, many: number) =>
      many > 0 &&
      Array.from({ length: many }, (_, index) => (seed * salt + index * 7) % 15).includes(place);
    if (pick(5, who.absent))
      return { ...base, absenceHours: '8.0000', absenceReason: 'Non justifiée', recorded: true };
    if (pick(3, who.odd))
      return {
        ...base,
        checkIn: '08:04',
        workedHours: '8.0000',
        anomaly: 'MISSING_PUNCH',
        recorded: true,
      };
    if (pick(11, who.late))
      return {
        ...base,
        checkIn: '10:30',
        checkOut: '17:00',
        workedHours: '5.5000',
        absenceHours: '2.5000',
        recorded: true,
      };
    if (who.overtime > 0 && place % 5 === 2)
      return {
        ...base,
        checkIn: '07:58',
        checkOut: '19:00',
        workedHours: '10.0000',
        overtime50: '2.0000',
        recorded: true,
      };
    return {
      ...base,
      checkIn: `07:5${(place + seed) % 10}`,
      checkOut: `17:0${(place * 3 + seed) % 10}`,
      workedHours: '8.0000',
      recorded: true,
    };
  }
  const rowOf = (who: Person, period: string): api.AttendanceRow => {
    const days = daysOf(period).map((date) => dayOf(who, date));
    const total = (key: 'workedHours' | 'absenceHours' | 'overtime50') =>
      wire(sum(days.map((item) => D(item[key]))));
    return {
      employeeId: who.id,
      code: who.code,
      name: fullName(who),
      nameAr: arabicName(who),
      jobTitle: who.jobTitle,
      days,
      totals: {
        workedDays: String(days.filter((item) => !D(item.workedHours).isZero()).length),
        workedHours: total('workedHours'),
        overtime: total('overtime50'),
        absenceHours: total('absenceHours'),
        leaveDays: String(days.filter((item) => item.nature === 'LEAVE').length),
        anomalies: days.filter((item) => item.anomaly).length,
      },
    };
  };
  const present = (period: string) =>
    PEOPLE.filter(
      (who) => who.hiredOn <= lastDayOf(period) && (!who.leftOn || who.leftOn >= `${period}-01`),
    );
  const IMPORTS: Answer<typeof api.attendance.month>['imports'] = [
    {
      id: uuid(),
      fileName: 'pointeuse-depot.csv',
      from: `${NOW}-01`,
      to: day(-1),
      rows: 418,
      rejected: 3,
      importedBy: 'Nadia Ouali',
      importedAt: at(-1, '16:42'),
    },
  ];

  // Payslips --------------------------------------------------------------------------

  type Run = api.PayrollRun & { slipData: api.Payslip[] };
  const RUNS: Run[] = [];
  const slipCache = new Map<string, api.Payslip>();

  function slipOf(who: Person, period: string, runId: string): api.Payslip {
    const row = rowOf(who, period);
    const contract =
      who.contracts.find(
        (item) =>
          item.startsOn <= lastDayOf(period) && (!item.endsOn || item.endsOn >= `${period}-01`),
      ) ?? who.contracts[0];
    const base = D(contract?.baseSalary ?? '0');
    const hours = D(contract?.monthlyHours ?? '173.33');
    const hourly = base.div(hours).toDecimalPlaces(4);
    const open = row.days.filter((item) => item.nature !== 'NOT_EMPLOYED');
    const presence = D(String(open.length)).div(row.days.length).toDecimalPlaces(8);
    const attended = open.filter(
      (item) => item.nature === 'WORK' && !D(item.absenceHours).gte('8'),
    ).length;
    const absence = sum(open.map((item) => D(item.absenceHours)));
    const overtime = sum(open.map((item) => D(item.overtime50)));
    const years = Number(period.slice(0, 4)) - Number(who.hiredOn.slice(0, 4));

    const lines: api.PayslipLine[] = [];
    const earnings: {
      amount: Decimal;
      isContributory: boolean;
      irgRule: api.Rubrique['irgRule'];
    }[] = [];
    const deductions: Decimal[] = [];
    const add = (
      item: api.Rubrique,
      amount: Decimal,
      shown: { base?: Decimal; rate?: string | null; units?: Decimal } = {},
    ) => {
      const rounded = roundMoney(amount);
      if (rounded.isZero()) return;
      if (item.kind === 'EARNING')
        earnings.push({
          amount: rounded,
          isContributory: item.isContributory,
          irgRule: item.irgRule,
        });
      else deductions.push(rounded);
      lines.push({
        code: item.code,
        label: item.labelFr,
        labelAr: item.labelAr,
        kind: item.kind,
        origin: 'RUBRIQUE',
        base: shown.base ? wire(shown.base) : null,
        rate: shown.rate ?? null,
        units: shown.units ? wire(shown.units) : null,
        amount: wire(rounded),
      });
    };
    const pay = base.times(presence).toDecimalPlaces(4);
    add(byCode('100'), pay, { base: pay, rate: '100.0000' });
    add(byCode('110'), absence.neg().times(hourly), { base: hourly, units: absence.neg() });
    add(byCode('120'), overtime.times(hourly).times('1.5'), {
      base: hourly,
      rate: '150.0000',
      units: overtime,
    });
    for (const own of who.rubriques.filter(
      (item) =>
        item.validFrom <= lastDayOf(period) && (!item.validTo || item.validTo >= `${period}-01`),
    )) {
      const item = found(RUBRIQUES.find((other) => other.id === own.payItemId));
      const rate = own.rate ?? item.rate;
      if (item.method === 'RATE_OF_BASE') {
        const on = item.code === '200' ? pay.times(years) : pay;
        add(item, on.times(rate ?? '0').div(100), { base: on, rate });
      } else add(item, D(own.value ?? item.value ?? '0'));
    }
    // Only the sales team earns them.
    if (who.department === 'Ventes')
      add(byCode('240'), base.times(Number(period.slice(5)) + 6).div(100));
    for (const code of ['300', '310']) {
      const item = byCode(code);
      const units = D(String(attended));
      add(item, units.times(item.value ?? '0'), { base: D(item.value ?? '0'), units });
    }
    const taken = who.advances
      .filter((item) => item.cancelledAt === null && item.grantedOn <= lastDayOf(period))
      .map((item) => roundMoney(D(item.amount).div(item.instalments)));
    const result = computeSlip({
      ruleset: SAMPLE_RULESET,
      fund: who.contributionFund,
      irgCategory: who.irgReducedRegime ? 'REDUCED' : 'STANDARD',
      earnings,
      deductions: [...deductions, ...taken],
      employerCharges: [],
    });
    const statutory = (
      code: string,
      label: string,
      labelAr: string,
      kind: api.PayslipLine['kind'],
      on: Decimal,
      rate: Decimal | null,
      amount: Decimal,
    ) => {
      if (amount.isZero() && on.isZero()) return;
      lines.push({
        code,
        label,
        labelAr,
        kind,
        origin: 'STATUTORY',
        base: wire(on),
        rate: rate && wire(rate),
        units: null,
        amount: wire(amount),
      });
    };
    for (const item of result.contributions) {
      statutory(
        item.scheme,
        item.scheme === 'CNAS' ? 'Cotisation CNAS' : item.scheme.replace('_', ' '),
        item.scheme === 'CNAS' ? 'اشتراك الضمان الاجتماعي CNAS' : item.scheme.replace('_', ' '),
        item.payer === 'EMPLOYEE' ? 'DEDUCTION' : 'EMPLOYER_CHARGE',
        item.base,
        item.rate,
        item.amount,
      );
    }
    const { tax } = result;
    statutory(
      'IRG',
      'IRG sur salaire',
      'الضريبة على الدخل الإجمالي للأجور',
      'DEDUCTION',
      tax.monthlyBase,
      null,
      tax.monthly.irg,
    );
    statutory(
      'IRG_PRIMES',
      'IRG sur primes non mensuelles',
      'الضريبة على المنح غير الشهرية',
      'DEDUCTION',
      tax.occasionalBase,
      D('10'),
      tax.occasional,
    );
    for (const amount of taken) {
      lines.push({
        code: 'AVANCE',
        label: 'Retenue sur avance',
        labelAr: 'اقتطاع من التسبيق',
        kind: 'DEDUCTION',
        origin: 'ADVANCE',
        base: null,
        rate: null,
        units: null,
        amount: wire(amount),
      });
    }
    lines.sort(
      (a, b) => Number(a.kind === 'EMPLOYER_CHARGE') - Number(b.kind === 'EMPLOYER_CHARGE'),
    );
    const before = RUNS.filter(
      (run) => run.period < period && run.period.startsWith(period.slice(0, 4)),
    ).flatMap((run) => run.slipData.filter((slip) => slip.employee.id === who.id));
    const year = (key: 'gross' | 'irg' | 'net', now: Decimal) =>
      wire(sum([now, ...before.map((slip) => D(slip[key]))]));
    const irg = tax.total;
    return {
      id: uuid(),
      runId,
      period,
      status: 'CALCULATED',
      isCorrection: false,
      employer: {
        legalName: 'SARL Tell Négoce',
        legalNameAr: 'ش.ذ.م.م تل للتجارة',
        address: 'Zone industrielle Oued Smar, lot 27, Alger',
        nif: '001416098765432',
        cnasEmployerNumber: settings.cnasEmployerNumber,
      },
      employee: {
        id: who.id,
        code: who.code,
        name: fullName(who),
        nameAr: arabicName(who),
        jobTitle: who.jobTitle,
        department: who.department,
        classification: contract?.classification ?? null,
        socialSecurityNo: who.socialSecurityNo,
        hiredOn: who.hiredOn,
        maritalStatus: who.maritalStatus,
        dependentChildren: who.dependentChildren,
        bankName: who.bankName,
        account: who.rib ?? who.ccpAccount,
      },
      workedDays: String(attended),
      workedHours: wire(D(String(attended)).times(8).plus(overtime)),
      absenceHours: wire(absence),
      lines,
      gross: wire(result.gross),
      contributionBase: wire(result.contributionBase),
      employeeContributions: wire(result.employeeContributions),
      employerContributions: wire(result.employerContributions),
      irgBase: wire(tax.base),
      irg: wire(irg),
      otherDeductions: wire(result.otherDeductions),
      net: wire(result.net),
      netInWordsFr: amountInWordsFr(result.net.toFixed(2)),
      tax: {
        monthlyBase: wire(tax.monthlyBase),
        slices: wire(tax.monthly.gross),
        abatement: wire(tax.monthly.abatement),
        smoothed: tax.monthly.smoothed,
        monthly: wire(tax.monthly.irg),
        occasionalBase: wire(tax.occasionalBase),
        occasional: wire(tax.occasional),
        backPayBase: wire(tax.backPayBase),
        backPay: wire(tax.backPay),
      },
      yearToDate: {
        gross: year('gross', result.gross),
        irg: year('irg', irg),
        net: year('net', result.net),
      },
      leaveBalance: who.leaveBalance,
      ruleset: { code: `DZ-${period.slice(0, 4)}`, version: 1 },
      validatedAt: null,
      recordHash: null,
    };
  }

  function compute(run: Run): Run {
    const previous = last(RUNS.filter((other) => other.period === shiftMonth(run.period, -1)));
    run.slipData = present(run.period).map((who) => slipOf(who, run.period, run.id));
    for (const slip of run.slipData) slipCache.set(slip.id, slip);
    run.payslips = run.slipData.map((slip) => ({
      id: slip.id,
      employeeId: slip.employee.id,
      code: slip.employee.code,
      name: slip.employee.name,
      nameAr: slip.employee.nameAr,
      jobTitle: slip.employee.jobTitle,
      workedDays: slip.workedDays,
      absenceHours: slip.absenceHours,
      gross: slip.gross,
      employeeContributions: slip.employeeContributions,
      irg: slip.irg,
      otherDeductions: slip.otherDeductions,
      net: slip.net,
      previousNet:
        previous?.slipData.find((other) => other.employee.id === slip.employee.id)?.net ?? null,
    }));
    const total = (
      key:
        | 'gross'
        | 'employeeContributions'
        | 'employerContributions'
        | 'irg'
        | 'otherDeductions'
        | 'net',
    ) => sum(run.slipData.map((slip) => D(slip[key])));
    run.slips = run.slipData.length;
    run.totals = {
      gross: wire(total('gross')),
      employeeContributions: wire(total('employeeContributions')),
      employerContributions: wire(total('employerContributions')),
      irg: wire(total('irg')),
      otherDeductions: wire(total('otherDeductions')),
      net: wire(total('net')),
      cost: wire(total('gross').plus(total('employerContributions'))),
    };
    run.issues = present(run.period).flatMap((who): api.HrIssue[] => {
      const odd = rowOf(who, run.period).totals.anomalies;
      return odd === 0
        ? []
        : [
            {
              severity: 'WARNING',
              code: 'missing_punches',
              employeeId: who.id,
              employeeName: fullName(who),
              params: { count: String(odd) },
            },
          ];
    });
    run.status = 'CALCULATED';
    return run;
  }
  const blankTotals = {
    gross: '0.0000',
    employeeContributions: '0.0000',
    employerContributions: '0.0000',
    irg: '0.0000',
    otherDeductions: '0.0000',
    net: '0.0000',
    cost: '0.0000',
  };
  const newRun = (period: string): Run => ({
    id: uuid(),
    period,
    runNo: RUNS.filter((run) => run.period === period).length + 1,
    status: 'DRAFT',
    correctsId: null,
    slips: 0,
    totals: blankTotals,
    validatedAt: null,
    validatedBy: null,
    sequenceNo: null,
    recordHash: null,
    version: 1,
    payslips: [],
    issues: [],
    ruleset: { code: `DZ-${period.slice(0, 4)}`, version: 1 },
    slipData: [],
  });
  const freeze = (run: Run, when: string) => {
    run.status = 'VALIDATED';
    run.validatedAt = when;
    run.validatedBy = 'Karim Benali';
    run.sequenceNo = String(RUNS.indexOf(run) + 41);
    run.recordHash = `7c1e${run.id.replace(/-/g, '').slice(-8)}a94f02d6b8e3517c`.padEnd(64, 'd');
    for (const slip of run.slipData) {
      slip.status = 'VALIDATED';
      slip.validatedAt = when;
      slip.recordHash = run.recordHash;
    }
  };
  for (const period of monthsOf(Number(YEAR)).filter((item) => item < NOW)) {
    const run = compute(newRun(period));
    RUNS.push(run);
    freeze(run, `${shiftMonth(period, 1)}-01T09:15:00.000Z`);
    run.issues = [];
  }
  RUNS.push(compute(newRun(NOW)));
  const runOf = (id: string) => found(RUNS.find((run) => run.id === id));
  const bare = (run: Run): api.PayrollRun => omit(run, 'slipData');
  const validated = (period: string) =>
    RUNS.filter((run) => run.period === period && run.status === 'VALIDATED');

  // Declarations ----------------------------------------------------------------------

  const FILES: api.ProducedFile[] = [];
  const keepFile = (
    kind: api.ProducedFile['kind'],
    period: string,
    fileName: string,
    employeeName: string | null = null,
  ): api.ProducedFile => {
    const file = {
      id: uuid(),
      kind,
      period,
      employeeName,
      fileName,
      createdAt: new Date().toISOString(),
      createdBy: 'Karim Benali',
    };
    FILES.unshift(file);
    return file;
  };
  monthsOf(Number(YEAR))
    .filter((period) => period < shiftMonth(NOW, -1))
    .forEach((period) => keepFile('CNAS_MONTHLY', period, `cnas-${period}.csv`));

  const monthlyOf = (period: string): api.MonthlyContributions => {
    const slips = validated(period).flatMap((run) => run.slipData);
    const total = (values: string[]) => sum(values.map((value) => D(value)));
    const [employee, employer] = [
      total(slips.map((slip) => slip.employeeContributions)),
      total(slips.map((slip) => slip.employerContributions)),
    ];
    return {
      period,
      validated: slips.length > 0,
      dueOn: slips.length > 0 ? lastDayOf(shiftMonth(period, 1)) : null,
      headcount: slips.length,
      entries: PEOPLE.filter((who) => who.hiredOn.startsWith(period)).length,
      exits: PEOPLE.filter((who) => who.leftOn?.startsWith(period)).length,
      lines:
        slips.length === 0
          ? []
          : [
              {
                fund: 'CNAS',
                scheme: 'CNAS',
                headcount: slips.length,
                base: wire(total(slips.map((slip) => slip.contributionBase))),
                employeeRate: '9.0000',
                employerRate: '26.0000',
                employee: wire(employee),
                employer: wire(employer),
                total: wire(employee.plus(employer)),
              },
            ],
      irg: wire(total(slips.map((slip) => slip.irg))),
      total: wire(employee.plus(employer)),
    };
  };
  const changed = (who: Person) => {
    who.version += 1;
    who.missing = who.socialSecurityNo ? [] : ['socialSecurityNo'];
    const contract = last(who.contracts);
    who.contractType = contract?.type ?? null;
    who.contractEndsOn = contract?.endsOn ?? null;
    who.baseSalary = contract?.baseSalary ?? null;
    return answer(who);
  };
  const answer = (who: Person): api.Employee => ({
    ...omit(who, 'absent', 'odd', 'late', 'overtime'),
    contracts: [...who.contracts].reverse(),
  });
  const clockHours = (from: string, to: string): Decimal => {
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const total = (minutes(to) - minutes(from) + 1440) % 1440;
    return D(String(Math.max(0, total - settings.breakMinutes)))
      .div(60)
      .toDecimalPlaces(4);
  };

  /** Reads a real file well enough to try the screen with one. */
  function readFile(content: string, asked: api.AttendanceLayout | undefined, month: string) {
    const lines = content.split(/\r?\n/).filter((line) => line.trim() !== '');
    const first = lines[0] ?? '';
    const delimiter =
      asked?.delimiter ??
      ([';', '\t', '|', ','] as const).find((sign) => first.includes(sign)) ??
      ';';
    const cells = lines.map((line) => line.split(delimiter).map((cell) => cell.trim()));
    const hasHeader = asked?.hasHeader ?? !/\d{2,4}[-/.]\d/.test(first);
    const sample = cells[hasHeader ? 1 : 0] ?? [];
    const dateAt = Math.max(
      0,
      sample.findIndex((cell) => /^\d{2,4}[-/.]\d{1,2}[-/.]\d{2,4}/.test(cell)),
    );
    const layout: api.AttendanceLayout = asked ?? {
      kind: 'PUNCHES',
      delimiter,
      hasHeader,
      dateOrder: /^\d{4}/.test(sample[dateAt] ?? '') ? 'YMD' : 'DMY',
      columns: {
        badge: 0,
        date: dateAt,
        time: sample.findIndex((cell) => /^\d{1,2}:\d{2}/.test(cell)),
        timeOut: null,
      },
    };
    if (layout.columns.time === -1) layout.columns.time = null;
    const rejections: api.AttendancePreview['rejections'] = [];
    const seen = new Map<string, string[]>();
    cells.slice(hasHeader ? 1 : 0).forEach((row, index) => {
      const reject = (code: api.AttendancePreview['rejections'][number]['code']) => {
        rejections.push({
          line: index + (hasHeader ? 2 : 1),
          content: lines[index + (hasHeader ? 1 : 0)] ?? '',
          code,
        });
      };
      const who = PEOPLE.find((item) => item.biometricId === row[layout.columns.badge]);
      if (!who) {
        reject('UNKNOWN_BADGE');
        return;
      }
      const parts = (row[layout.columns.date] ?? '').split(/[-/. T]/);
      const [year, monthNo, dayNo] =
        layout.dateOrder === 'YMD'
          ? parts
          : layout.dateOrder === 'DMY'
            ? [parts[2], parts[1], parts[0]]
            : [parts[2], parts[0], parts[1]];
      const date = `${year}-${monthNo?.padStart(2, '0')}-${dayNo?.padStart(2, '0')}`;
      if (!/^\d{4}-(0\d|1[0-2])-[0-3]\d$/.test(date)) {
        reject('BAD_DATE');
        return;
      }
      if (!date.startsWith(month)) {
        reject('OUT_OF_PERIOD');
        return;
      }
      const time = row[layout.columns.time ?? layout.columns.date] ?? '';
      const key = `${who.id} ${date}`;
      seen.set(key, [...(seen.get(key) ?? []), time.slice(-8, -3) || time]);
    });
    const named = new Set([...seen.keys()].map((key) => key.split(' ')[0]));
    const dates = [...seen.keys()].map((key) => key.split(' ')[1] ?? '').sort();
    return {
      layout,
      sample: cells.slice(0, 8),
      period: dates[0] ? { from: dates[0], to: last(dates) ?? dates[0] } : null,
      rows: lines.length - (hasHeader ? 1 : 0),
      days: seen.size,
      employees: named.size,
      missingPunches: [...seen.values()].filter((times) => times.length === 1).length,
      rejections,
      rejected: rejections.length,
      silent: present(month)
        .filter((who) => who.biometricId && !named.has(who.id))
        .map((who) => ({ employeeId: who.id, name: fullName(who) })),
    };
  }

  return [
    route(api.employees.list, ({ query }) => {
      const left = PEOPLE.filter((who) => who.leftOn !== null);
      const pool =
        query.status === 'LEFT'
          ? left
          : query.status === 'ALL'
            ? PEOPLE
            : PEOPLE.filter((who) => who.leftOn === null);
      return {
        ...page(
          pool
            .filter((who) =>
              matches(query.q, fullName(who), arabicName(who), who.code, who.jobTitle),
            )
            .sort((a, b) => a.lastName.localeCompare(b.lastName, 'fr')),
        ),
        present: PEOPLE.length - left.length,
        left: left.length,
      };
    }),
    route(api.employees.get, ({ params }) => answer(people(params.id))),
    route(api.employees.create, ({ body }) => {
      const { contract, ...identity } = body;
      const who = person(identity.lastName, identity.firstName, {
        ar: ['', ''],
        job: '',
        department: '',
        hired: identity.hiredOn,
        salary: contract.baseSalary,
      });
      Object.assign(who, identity, {
        code: identity.code ?? who.code,
        socialSecurityNo: identity.socialSecurityNo ?? null,
        contracts: [
          contractOf(contract.startsOn, contract.baseSalary, {
            type: contract.type,
            endsOn: contract.endsOn ?? null,
            classification: contract.classification ?? null,
          }),
        ],
      });
      PEOPLE.push(who);
      return changed(who);
    }),
    route(api.employees.update, ({ params, body }) => {
      const who = people(params.id);
      if (body.version !== who.version) throw new MockProblem('resource.version_conflict');
      Object.assign(who, omit(body, 'version'));
      return changed(who);
    }),
    route(api.employees.leave, ({ params, body }) => {
      const who = people(params.id);
      who.leftOn = body.leftOn;
      who.leaveReason = body.reason;
      return changed(who);
    }),
    route(api.employees.addContract, ({ params, body }) => {
      const who = people(params.id);
      const current = last(who.contracts);
      if (current) {
        const eve = new Date(`${body.startsOn}T00:00:00Z`);
        eve.setUTCDate(eve.getUTCDate() - 1);
        current.endsOn = eve.toISOString().slice(0, 10);
      }
      who.contracts.push(
        contractOf(body.startsOn, body.baseSalary, {
          type: body.type,
          endsOn: body.endsOn ?? null,
          trialEndsOn: body.trialEndsOn ?? null,
          classification: body.classification ?? null,
        }),
      );
      return changed(who);
    }),
    route(api.employees.assignRubrique, ({ params, body }) => {
      const who = people(params.id);
      const item = found(RUBRIQUES.find(({ id }) => id === body.payItemId));
      item.assigned += 1;
      who.rubriques.push({
        id: uuid(),
        payItemId: item.id,
        code: item.code,
        labelFr: item.labelFr,
        labelAr: item.labelAr,
        value: body.value ?? null,
        rate: body.rate ?? null,
        units: body.units ?? null,
        validFrom: body.validFrom,
        validTo: body.validTo ?? null,
      });
      return changed(who);
    }),
    route(api.employees.endRubrique, ({ params, body }) => {
      const who = people(params.id);
      if (body.validTo === null)
        who.rubriques = who.rubriques.filter(({ id }) => id !== params.rubriqueId);
      else found(who.rubriques.find(({ id }) => id === params.rubriqueId)).validTo = body.validTo;
      return changed(who);
    }),
    route(api.employees.grantAdvance, ({ params, body }) => {
      const who = people(params.id);
      who.advances.push({
        id: uuid(),
        employeeId: who.id,
        grantedOn: body.grantedOn,
        amount: D(body.amount).toFixed(4),
        instalments: body.instalments,
        recovered: '0.0000',
        remaining: D(body.amount).toFixed(4),
        note: body.note ?? null,
        cancelledAt: null,
      });
      return changed(who);
    }),
    route(api.employees.cancelAdvance, ({ params }) => {
      const who = people(params.id);
      found(who.advances.find(({ id }) => id === params.advanceId)).cancelledAt = at(0);
      return changed(who);
    }),

    route(api.leaves.list, ({ query }) =>
      page(
        LEAVES.filter(
          (item) =>
            (!query.status || item.status === query.status) &&
            (!query.employeeId || item.employeeId === query.employeeId),
        ),
      ),
    ),
    route(api.leaves.request, ({ body }) => {
      const days = (Date.parse(body.endsOn) - Date.parse(body.startsOn)) / 86_400_000 + 1;
      if (days < 1)
        throw new MockProblem('request.invalid', {
          fields: [{ path: 'endsOn', code: 'before_start' }],
        });
      const item: api.LeaveRequest = {
        id: uuid(),
        employeeId: body.employeeId,
        employeeName: fullName(people(body.employeeId)),
        kind: body.kind,
        status: 'REQUESTED',
        startsOn: body.startsOn,
        endsOn: body.endsOn,
        days: String(days),
        note: body.note ?? null,
        version: 1,
      };
      LEAVES.unshift(item);
      return item;
    }),
    route(api.leaves.decide, ({ params, body }) => {
      const item = found(LEAVES.find(({ id }) => id === params.id));
      item.status = body.status;
      item.version += 1;
      return { ...item };
    }),

    route(api.rubriques.list, () => ({
      items: [...RUBRIQUES].sort((a, b) => a.position - b.position),
      variables: VARIABLES,
    })),
    route(api.rubriques.create, ({ body }) => {
      if (RUBRIQUES.some(({ code }) => code === body.code))
        throw new MockProblem('resource.already_exists', {
          fields: [{ path: 'code', code: 'already_exists' }],
        });
      const item = rubrique(body.code, body.labelFr, body.labelAr ?? '', {
        ...omit(body, 'value', 'rate', 'formula', 'labelAr', 'glAccountCode'),
        value: body.value ?? null,
        rate: body.rate ?? null,
        formula: body.formula ?? null,
        labelAr: body.labelAr ?? null,
        glAccountCode: body.glAccountCode ?? null,
      });
      RUBRIQUES.push(item);
      return item;
    }),
    route(api.rubriques.update, ({ params, body }) => {
      const item = found(RUBRIQUES.find(({ id }) => id === params.id));
      Object.assign(item, omit(body, 'version', 'archived'), {
        version: item.version + 1,
        ...(body.archived === undefined ? {} : { archivedAt: body.archived ? at(0) : null }),
      });
      return { ...item };
    }),
    route(api.rubriques.installDefaults, () => ({ created: 0 })),
    route(api.rubriques.tryFormula, ({ body }) => tryFormula(body.formula, EXAMPLE)),

    route(api.payrollSetup.get, () => ({ ...settings })),
    route(api.payrollSetup.update, ({ body }) => {
      Object.assign(settings, body, { version: settings.version + 1 });
      return { ...settings };
    }),
    route(api.company.read, () => company()),
    route(api.company.update, ({ body }) => {
      if (body.cnasEmployerNumber !== undefined)
        settings.cnasEmployerNumber = body.cnasEmployerNumber;
      if (body.cacobatphNumber !== undefined) settings.cacobatphNumber = body.cacobatphNumber;
      companyVersion += 1;
      return company();
    }),

    route(api.attendance.month, ({ query }) => ({
      month: query.month,
      rows: present(query.month)
        .sort((a, b) => a.lastName.localeCompare(b.lastName, 'fr'))
        .map((who) => rowOf(who, query.month)),
      imports: IMPORTS.filter((item) => item.from.startsWith(query.month)),
      payrollValidated: validated(query.month).length > 0,
    })),
    route(api.attendance.correct, ({ params, body }) => {
      const who = people(params.employeeId);
      const key = `${who.id} ${params.date}`;
      if (body.kind === 'CLEAR') corrections.delete(key);
      else
        corrections.set(
          key,
          body.kind === 'PRESENT'
            ? {
                kind: 'PRESENT',
                checkIn: body.checkIn,
                checkOut: body.checkOut,
                hours: clockHours(body.checkIn, body.checkOut),
                reason: null,
              }
            : {
                kind: 'ABSENT',
                checkIn: null,
                checkOut: null,
                hours: D(body.hours ?? '8'),
                reason: body.reason,
              },
        );
      return dayOf(who, params.date);
    }),
    route(api.attendance.preview, ({ body }) => readFile(body.content, body.layout, body.month)),
    route(api.attendance.import, ({ body }) => {
      const read = readFile(body.content, body.layout, body.month);
      const entry = {
        id: uuid(),
        fileName: body.fileName,
        from: read.period?.from ?? `${body.month}-01`,
        to: read.period?.to ?? lastDayOf(body.month),
        rows: read.rows,
        rejected: read.rejected,
        importedBy: 'Karim Benali',
        importedAt: new Date().toISOString(),
      };
      IMPORTS.unshift(entry);
      return { ...entry, days: read.days, missingPunches: read.missingPunches };
    }),

    route(api.payrollRuns.list, ({ query }) => {
      const open = RUNS.find((run) => run.status === 'CALCULATED');
      const done = RUNS.filter((run) => run.status === 'VALIDATED').map((run) => run.period);
      const next = open?.period ?? (done.length ? shiftMonth(done.sort().at(-1) ?? NOW, 1) : NOW);
      return {
        items: RUNS.filter((run) => run.period.startsWith(String(query.year))).map((run) =>
          omit(run, 'slipData', 'payslips', 'issues', 'ruleset'),
        ),
        next,
        employees: present(next).length,
      };
    }),
    route(api.payrollRuns.get, ({ params }) => bare(runOf(params.id))),
    route(api.payrollRuns.prepare, ({ body }) => {
      const first = validated(body.month)[0];
      const run = newRun(body.month);
      RUNS.push(run);
      compute(run);
      if (first) {
        // Nothing changed since: every difference is nil.
        run.correctsId = first.id;
        run.totals = blankTotals;
        run.payslips = [];
        run.slips = 0;
        run.issues = [];
      }
      return bare(run);
    }),
    route(api.payrollRuns.recalculate, ({ params }) => {
      const run = runOf(params.id);
      compute(run);
      run.version += 1;
      return bare(run);
    }),
    route(api.payrollRuns.discard, ({ params }) => {
      RUNS.splice(RUNS.indexOf(runOf(params.id)), 1);
      return nothing;
    }),
    route(api.payrollRuns.validate, ({ params, body }) => {
      const run = runOf(params.id);
      if (run.version !== body.version) throw new MockProblem('resource.version_conflict');
      freeze(run, new Date().toISOString());
      run.version += 1;
      return bare(run);
    }),
    route(api.payrollRuns.transfers, ({ params }) => {
      const run = runOf(params.id);
      const paid = run.slipData.filter((slip) => slip.employee.account !== null);
      return {
        total: wire(sum(paid.map((slip) => D(slip.net)))),
        count: paid.length,
        issues: run.slipData
          .filter((slip) => slip.employee.account === null)
          .map((slip) => ({
            severity: 'WARNING' as const,
            code: 'no_account',
            employeeId: slip.employee.id,
            employeeName: slip.employee.name,
          })),
      };
    }),
    route(api.payrollRuns.transferFile, ({ params }) => {
      const run = runOf(params.id);
      return text(
        `virements-${run.period}.csv`,
        run.slipData
          .filter((slip) => slip.employee.account !== null)
          .map((slip) => `${slip.employee.account};${slip.employee.name};${slip.net}`)
          .join('\r\n'),
      );
    }),
    route(api.payslips.get, ({ params }) => found(slipCache.get(params.id))),

    route(api.payrollDeclarations.year, ({ query }) => {
      const months = monthsOf(query.year).map(monthlyOf);
      const halves = ([1, 2] as const).map((half) => {
        const gross = sum(
          RUNS.filter(
            (run) =>
              run.status === 'VALIDATED' &&
              run.period.startsWith(String(query.year)) &&
              Number(run.period.slice(5)) <= 6 === (half === 1),
          ).map((run) => D(run.totals.gross)),
        );
        return {
          half,
          base: wire(gross),
          taxes: payrollTaxes(SAMPLE_RULESET, gross).map((tax) => ({
            scheme: tax.scheme,
            rate: wire(tax.rate),
            amount: wire(tax.amount),
          })),
        };
      });
      return {
        months,
        halfYears: halves,
        produced: FILES.filter((file) => file.period.startsWith(String(query.year))),
      };
    }),
    route(api.payrollDeclarations.exportMonth, ({ body }) => ({
      items: [
        keepFile(
          body.fund === 'CNAS' ? 'CNAS_MONTHLY' : 'CACOBATPH',
          body.month,
          `${body.fund.toLowerCase()}-${body.month}.csv`,
        ),
      ],
    })),
    route(api.payrollDeclarations.das, ({ query }) => {
      const runs = RUNS.filter(
        (run) => run.status === 'VALIDATED' && run.period.startsWith(String(query.year)),
      );
      const rows = PEOPLE.filter((who) => who.contributionFund === query.fund).flatMap((who) => {
        const slips = runs.flatMap((run) =>
          run.slipData.filter((slip) => slip.employee.id === who.id),
        );
        if (slips.length === 0) return [];
        const quarters = [0, 1, 2, 3].map((index) => {
          const mine = slips.filter(
            (slip) => Math.floor((Number(slip.period.slice(5)) - 1) / 3) === index,
          );
          return {
            days: wire(sum(mine.map((slip) => D(slip.workedDays)))),
            amount: wire(sum(mine.map((slip) => D(slip.contributionBase)))),
          };
        });
        return [
          {
            employeeId: who.id,
            code: who.code,
            name: fullName(who),
            socialSecurityNo: who.socialSecurityNo,
            quarters,
            total: wire(sum(quarters.map((quarter) => D(quarter.amount)))),
            irg: wire(sum(slips.map((slip) => D(slip.irg)))),
          },
        ];
      });
      return {
        year: query.year,
        fund: query.fund,
        rows,
        total: wire(sum(rows.map((row) => D(row.total)))),
        headcount: rows.length,
        dueOn: rows.length > 0 ? `${query.year + 1}-01-31` : null,
        monthsValidated: runs.map((run) => Number(run.period.slice(5))),
        issues: rows
          .filter((row) => row.socialSecurityNo === null)
          .map((row) => ({
            severity: 'BLOCKING' as const,
            code: 'missing_field',
            employeeId: row.employeeId,
            employeeName: row.name,
            params: { field: 'socialSecurityNo' },
          })),
      };
    }),
    route(api.payrollDeclarations.exportDas, ({ body }) => ({
      items: ['E', 'S'].map((part) =>
        keepFile('DAS', String(body.year), `D${String(body.year).slice(2)}${part}16.txt`),
      ),
    })),
    route(api.payrollDeclarations.ats, ({ query }) => {
      const who = people(query.employeeId);
      const until = query.lastWorkedOn.slice(0, 7);
      const months = Array.from({ length: 12 }, (_, index) => {
        const period = shiftMonth(until, index - 12);
        const slip = validated(period)
          .flatMap((run) => run.slipData)
          .find((item) => item.employee.id === who.id);
        return {
          period,
          days: slip?.workedDays ?? '0',
          hours: slip?.workedHours ?? '0',
          base: slip?.contributionBase ?? '0',
          employeeShare: slip?.employeeContributions ?? '0',
          missing: slip === undefined,
        };
      });
      const total = (key: 'days' | 'hours' | 'base' | 'employeeShare') =>
        wire(sum(months.map((item) => D(item[key]))));
      const absent = months.filter((item) => item.missing).map((item) => item.period);
      const about = { employeeId: who.id, employeeName: fullName(who) };
      return {
        employee: who,
        birthDate: who.birthDate,
        socialSecurityNo: who.socialSecurityNo,
        employer: {
          legalName: 'SARL Tell Négoce',
          legalNameAr: 'ش.ذ.م.م تل للتجارة',
          address: 'Zone industrielle Oued Smar, lot 27, Alger',
          nif: '001416098765432',
          cnasEmployerNumber: settings.cnasEmployerNumber,
        },
        lastWorkedOn: query.lastWorkedOn,
        resumedOn: query.resumedOn ?? null,
        months,
        totals: {
          days: total('days'),
          hours: total('hours'),
          base: total('base'),
          employeeShare: total('employeeShare'),
        },
        issues: [
          ...(who.socialSecurityNo
            ? []
            : [
                {
                  severity: 'BLOCKING' as const,
                  code: 'missing_field',
                  ...about,
                  params: { field: 'socialSecurityNo' },
                },
              ]),
          ...(absent.length === 0
            ? []
            : [
                {
                  severity: 'WARNING' as const,
                  code: 'month_missing',
                  ...about,
                  params: { months: absent.join(', ') },
                },
              ]),
        ],
      };
    }),
    route(api.payrollDeclarations.exportAts, ({ body }) => ({
      items: [
        keepFile(
          'ATS',
          body.lastWorkedOn.slice(0, 4),
          `ats-${people(body.employeeId).code}-${body.lastWorkedOn}.csv`,
          fullName(people(body.employeeId)),
        ),
      ],
    })),
    route(api.payrollDeclarations.download, ({ params }) => {
      const file = found(FILES.find(({ id }) => id === params.id));
      return text(file.fileName, `${file.kind} ${file.period}`);
    }),
  ];

  function company(): Answer<typeof api.company.read> {
    return {
      id: COMPANY,
      code: 'SIEGE',
      legalName: 'SARL Tell Négoce',
      legalNameAr: 'ش.ذ.م.م تل للتجارة',
      legalForm: 'SARL',
      taxRegime: 'REEL',
      rc: '16/00-0987654B16',
      nif: '001416098765432',
      nis: '001416010027531',
      ai: '16209874531',
      activityLabel: 'Commerce de gros de produits alimentaires',
      shareCapital: '5000000.0000',
      address: 'Zone industrielle Oued Smar, lot 27, Alger',
      addressAr: null,
      wilayaCode: '16',
      phone: null,
      email: null,
      taxOffice: null,
      tradeName: null,
      website: null,
      blAuthorizationNo: null,
      blAuthorizationDate: null,
      closingGraceTime: '10:00',
      stampRefundReducesG50: false,
      logoFileId: null,
      establishments: [],
      cnasEmployerNumber: settings.cnasEmployerNumber,
      cacobatphNumber: settings.cacobatphNumber,
      version: companyVersion,
    };
  }
};

const text = (name: string, content: string) => ({
  name,
  mimeType: 'text/plain',
  bytes: new TextEncoder().encode(content),
});
