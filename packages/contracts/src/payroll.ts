import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { fileAnswer } from './files.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  noContent,
  pageOf,
  pageQuery,
  positiveDecimalString,
  rateString,
  reason,
  uuid,
  version,
} from './primitives.js';

/**
 * Employees, attendance, payroll runs and social declarations of one company (`x-dossier-id`).
 * Figures that show what somebody earns need `payroll.salary.read`.
 */

const payroll = { audience: 'tenant', gate: { module: 'payroll_hr' } } as const;
const text = (max: number) => z.string().trim().min(1).max(max).nullable().optional();
const code = z
  .string()
  .trim()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, 'code');
/** Money in centimes at the finest, above zero. */
const amount = z.string().regex(/^(?=.*[1-9])\d{1,14}(\.\d{1,2}0{0,2})?$/, 'amount');
const signedAmount = z.string().regex(/^-?\d{1,14}(\.\d{1,4})?$/, 'decimal');
const year = z.coerce.number().int().min(2025).max(2100);
const month = z.coerce.number().int().min(1).max(12);
/** `2026-03` */
export const payPeriod = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'period');
/** Something to correct, as a translation code. `BLOCKING` prevents the next step. */
export const hrIssue = z.object({
  severity: z.enum(['BLOCKING', 'WARNING']),
  code: z.string(),
  employeeId: uuid.nullable(),
  employeeName: z.string().nullable(),
  params: z.record(z.string(), z.string()).optional(),
});
export type HrIssue = z.infer<typeof hrIssue>;

// Employees ---------------------------------------------------------------------------

export const contributionFund = z.enum(['CNAS', 'CACOBATPH']);
export const contractType = z.enum(['CDI', 'CDD', 'APPRENTICESHIP', 'CTA', 'PART_TIME', 'OTHER']);
export const maritalStatus = z.enum(['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED']);

export const employeeSummary = z.object({
  id: uuid,
  code: z.string(),
  lastName: z.string(),
  firstName: z.string(),
  lastNameAr: z.string().nullable(),
  firstNameAr: z.string().nullable(),
  jobTitle: z.string().nullable(),
  department: z.string().nullable(),
  contributionFund,
  contractType: contractType.nullable(),
  hiredOn: fiscalDate,
  leftOn: fiscalDate.nullable(),
  /** End of a fixed-term contract. */
  contractEndsOn: fiscalDate.nullable(),
  /** Null without the right to see salaries. */
  baseSalary: decimalString.nullable(),
  /** Fields that a declaration will ask for. */
  missing: z.array(z.string()),
});
export type EmployeeSummary = z.infer<typeof employeeSummary>;

export const employmentContract = z.object({
  id: uuid,
  type: contractType,
  startsOn: fiscalDate,
  endsOn: fiscalDate.nullable(),
  trialEndsOn: fiscalDate.nullable(),
  baseSalary: decimalString.nullable(),
  monthlyHours: decimalString,
  classification: z.string().nullable(),
});
export const employeeRubrique = z.object({
  id: uuid,
  payItemId: uuid,
  code: z.string(),
  labelFr: z.string(),
  labelAr: z.string().nullable(),
  value: decimalString.nullable(),
  rate: decimalString.nullable(),
  units: decimalString.nullable(),
  validFrom: fiscalDate,
  validTo: fiscalDate.nullable(),
});
export type EmployeeRubrique = z.infer<typeof employeeRubrique>;
export const salaryAdvance = z.object({
  id: uuid,
  employeeId: uuid,
  grantedOn: fiscalDate,
  amount: decimalString,
  instalments: z.int(),
  recovered: decimalString,
  remaining: decimalString,
  note: z.string().nullable(),
  cancelledAt: instant.nullable(),
});
export const leaveKind = z.enum([
  'ANNUAL',
  'SICK',
  'MATERNITY',
  'UNPAID',
  'EXCEPTIONAL',
  'RECUPERATION',
]);
export const leaveStatus = z.enum(['REQUESTED', 'APPROVED', 'REFUSED', 'CANCELLED']);
export const leaveRequest = z.object({
  id: uuid,
  employeeId: uuid,
  employeeName: z.string(),
  kind: leaveKind,
  status: leaveStatus,
  startsOn: fiscalDate,
  endsOn: fiscalDate,
  days: decimalString,
  note: z.string().nullable(),
  version,
});
export type LeaveRequest = z.infer<typeof leaveRequest>;
/** Annual leave runs from 1 July to 30 June (law 90-11). */
export const leaveBalance = z.object({
  from: fiscalDate,
  to: fiscalDate,
  earned: decimalString,
  taken: decimalString,
  left: decimalString,
});

export const employee = employeeSummary.extend({
  birthDate: fiscalDate.nullable(),
  /** Only the year is known: declared as 1 January. */
  birthDatePresumed: z.boolean(),
  birthPlace: z.string().nullable(),
  sex: z.enum(['M', 'F']).nullable(),
  nationalityCode: z.string(),
  nationalId: z.string().nullable(),
  birthCertificateNo: z.string().nullable(),
  fatherFirstName: z.string().nullable(),
  motherLastName: z.string().nullable(),
  motherFirstName: z.string().nullable(),
  socialSecurityNo: z.string().nullable(),
  maritalStatus: maritalStatus.nullable(),
  dependentChildren: z.int(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  postalCode: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  bankName: z.string().nullable(),
  /** Null without the right to see salaries, like the CCP account. */
  rib: z.string().nullable(),
  ccpAccount: z.string().nullable(),
  irgReducedRegime: z.boolean(),
  biometricId: z.string().nullable(),
  leaveReason: z.string().nullable(),
  contracts: z.array(employmentContract),
  rubriques: z.array(employeeRubrique),
  advances: z.array(salaryAdvance),
  leaveBalance: leaveBalance.nullable(),
  version,
});
export type Employee = z.infer<typeof employee>;

const digits = (length: number, code: string) =>
  z
    .string()
    .regex(new RegExp(`^\\d{${length}}$`), code)
    .nullable()
    .optional();
const identity = z.strictObject({
  code: code.optional(),
  lastName: z.string().trim().min(1).max(120),
  firstName: z.string().trim().min(1).max(120),
  lastNameAr: text(120),
  firstNameAr: text(120),
  birthDate: fiscalDate.nullable().optional(),
  birthDatePresumed: z.boolean().optional(),
  birthPlace: text(160),
  sex: z.enum(['M', 'F']).nullable().optional(),
  nationalityCode: z
    .string()
    .regex(/^\d{3}$/)
    .optional(),
  nationalId: digits(18, 'national_id'),
  birthCertificateNo: text(10),
  fatherFirstName: text(80),
  motherLastName: text(80),
  motherFirstName: text(80),
  socialSecurityNo: digits(12, 'social_security_no'),
  maritalStatus: maritalStatus.nullable().optional(),
  dependentChildren: z.int().min(0).max(30).optional(),
  address: text(400),
  city: text(80),
  postalCode: digits(5, 'postal_code'),
  phone: text(60),
  email: z.email().max(254).nullable().optional(),
  bankName: text(120),
  rib: digits(20, 'rib'),
  ccpAccount: text(20),
  department: text(120),
  jobTitle: text(160),
  contributionFund: contributionFund.optional(),
  irgReducedRegime: z.boolean().optional(),
  biometricId: text(40),
  hiredOn: fiscalDate,
});
const contractInput = z.strictObject({
  type: contractType,
  startsOn: fiscalDate,
  endsOn: fiscalDate.nullable().optional(),
  trialEndsOn: fiscalDate.nullable().optional(),
  baseSalary: amount,
  monthlyHours: positiveDecimalString.optional(),
  classification: text(80),
});

const readEmployees = { ...payroll, permission: 'payroll.employee.read' } as const;
const manageEmployees = { ...payroll, permission: 'payroll.employee.manage' } as const;
const manageSalaries = { ...payroll, permission: 'payroll.salary.manage' } as const;

export const employees = {
  list: endpoint({
    id: 'employees.list',
    method: 'GET',
    path: '/api/v1/employees',
    access: readEmployees,
    query: pageQuery.extend({ status: z.enum(['PRESENT', 'LEFT', 'ALL']).default('PRESENT') }),
    response: pageOf(employeeSummary).extend({ present: z.int(), left: z.int() }),
  }),
  get: endpoint({
    id: 'employees.get',
    method: 'GET',
    path: '/api/v1/employees/:id',
    access: readEmployees,
    params: idParams,
    response: employee,
  }),
  /** The first contract comes with the employee. */
  create: endpoint({
    id: 'employees.create',
    method: 'POST',
    path: '/api/v1/employees',
    access: manageSalaries,
    body: identity.extend({ contract: contractInput }),
    response: employee,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'employees.update',
    method: 'PATCH',
    path: '/api/v1/employees/:id',
    access: manageEmployees,
    params: idParams,
    body: identity.partial().extend({ version }),
    response: employee,
  }),
  leave: endpoint({
    id: 'employees.leave',
    method: 'POST',
    path: '/api/v1/employees/:id/leave',
    access: manageEmployees,
    params: idParams,
    body: z.strictObject({ leftOn: fiscalDate, reason, version }),
    response: employee,
  }),
  /** Ends the contract in progress the day before. */
  addContract: endpoint({
    id: 'employees.addContract',
    method: 'POST',
    path: '/api/v1/employees/:id/contracts',
    access: manageSalaries,
    params: idParams,
    body: contractInput,
    response: employee,
    status: 201,
    idempotent: true,
  }),
  assignRubrique: endpoint({
    id: 'employees.assignRubrique',
    method: 'POST',
    path: '/api/v1/employees/:id/rubriques',
    access: manageSalaries,
    params: idParams,
    body: z.strictObject({
      payItemId: uuid,
      value: signedAmount.nullable().optional(),
      rate: rateString.nullable().optional(),
      units: positiveDecimalString.nullable().optional(),
      validFrom: fiscalDate,
      /** The last day of the same month for an amount paid once. */
      validTo: fiscalDate.nullable().optional(),
    }),
    response: employee,
    status: 201,
    idempotent: true,
  }),
  endRubrique: endpoint({
    id: 'employees.endRubrique',
    method: 'POST',
    path: '/api/v1/employees/:id/rubriques/:rubriqueId/end',
    access: manageSalaries,
    params: idParams.extend({ rubriqueId: uuid }),
    /** Without a date the entry is removed, as if it had never existed. */
    body: z.strictObject({ validTo: fiscalDate.nullable() }),
    response: employee,
  }),
  grantAdvance: endpoint({
    id: 'employees.grantAdvance',
    method: 'POST',
    path: '/api/v1/employees/:id/advances',
    access: manageSalaries,
    params: idParams,
    body: z.strictObject({
      grantedOn: fiscalDate,
      amount,
      instalments: z.int().min(1).max(60),
      note: text(300),
    }),
    response: employee,
    status: 201,
    idempotent: true,
  }),
  cancelAdvance: endpoint({
    id: 'employees.cancelAdvance',
    method: 'POST',
    path: '/api/v1/employees/:id/advances/:advanceId/cancel',
    access: manageSalaries,
    params: idParams.extend({ advanceId: uuid }),
    response: employee,
  }),
};

// Leave -------------------------------------------------------------------------------

export const leaves = {
  list: endpoint({
    id: 'leaves.list',
    method: 'GET',
    path: '/api/v1/leaves',
    access: { ...payroll, permission: 'payroll.attendance.read' },
    query: pageQuery
      .omit({ q: true })
      .extend({ status: leaveStatus.optional(), employeeId: uuid.optional() }),
    response: pageOf(leaveRequest),
  }),
  request: endpoint({
    id: 'leaves.request',
    method: 'POST',
    path: '/api/v1/leaves',
    access: { ...payroll, permission: 'payroll.attendance.manage' },
    body: z.strictObject({
      employeeId: uuid,
      kind: leaveKind,
      startsOn: fiscalDate,
      endsOn: fiscalDate,
      note: text(300),
    }),
    response: leaveRequest,
    status: 201,
    idempotent: true,
  }),
  decide: endpoint({
    id: 'leaves.decide',
    method: 'POST',
    path: '/api/v1/leaves/:id/decide',
    access: { ...payroll, permission: 'payroll.leave.approve' },
    params: idParams,
    body: z.strictObject({ status: z.enum(['APPROVED', 'REFUSED', 'CANCELLED']), version }),
    response: leaveRequest,
  }),
};

// Rubriques ---------------------------------------------------------------------------

export const payItemKind = z.enum(['EARNING', 'DEDUCTION', 'EMPLOYER_CHARGE', 'INFORMATION']);
export const payItemMethod = z.enum(['FIXED', 'RATE_OF_BASE', 'UNITS_TIMES_RATE', 'FORMULA']);
export const irgRule = z.enum(['NONE', 'MONTHLY', 'OCCASIONAL', 'BACK_PAY']);
export const rubrique = z.object({
  id: uuid,
  code: z.string(),
  labelFr: z.string(),
  labelAr: z.string().nullable(),
  kind: payItemKind,
  method: payItemMethod,
  /** The amount (`FIXED`), or the price of one unit (`UNITS_TIMES_RATE`; empty: hourly pay). */
  value: decimalString.nullable(),
  /** A percentage: of the base, or applied to the price of the unit. */
  rate: decimalString.nullable(),
  /** The base, the number of units or the whole amount, depending on the method. */
  formula: z.string().nullable(),
  isContributory: z.boolean(),
  irgRule,
  appliesToAll: z.boolean(),
  glAccountCode: z.string().nullable(),
  position: z.int(),
  /** Employees who have it now. */
  assigned: z.int(),
  archivedAt: instant.nullable(),
  version,
});
export type Rubrique = z.infer<typeof rubrique>;
const rubriqueInput = z.strictObject({
  code,
  labelFr: z.string().trim().min(2).max(160),
  labelAr: text(160),
  kind: payItemKind,
  method: payItemMethod,
  value: signedAmount.nullable().optional(),
  rate: rateString.nullable().optional(),
  formula: z.string().trim().min(1).max(500).nullable().optional(),
  isContributory: z.boolean(),
  irgRule,
  appliesToAll: z.boolean(),
  glAccountCode: z
    .string()
    .regex(/^\d{2,20}$/)
    .nullable()
    .optional(),
  position: z.int().min(0).max(9999),
});
export const formulaVariable = z.object({
  name: z.string(),
  fr: z.string(),
  ar: z.string(),
  /** Its value for the example employee. */
  example: decimalString,
});
const manageRubriques = { ...payroll, permission: 'payroll.rubrique.manage' } as const;

export const rubriques = {
  list: endpoint({
    id: 'rubriques.list',
    method: 'GET',
    path: '/api/v1/payroll-rubriques',
    access: { ...payroll, permission: 'payroll.rubrique.read' },
    response: z.object({ items: z.array(rubrique), variables: z.array(formulaVariable) }),
  }),
  create: endpoint({
    id: 'rubriques.create',
    method: 'POST',
    path: '/api/v1/payroll-rubriques',
    access: manageRubriques,
    body: rubriqueInput,
    response: rubrique,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'rubriques.update',
    method: 'PATCH',
    path: '/api/v1/payroll-rubriques/:id',
    access: manageRubriques,
    params: idParams,
    body: rubriqueInput.partial().extend({ version, archived: z.boolean().optional() }),
    response: rubrique,
  }),
  /** The usual Algerian rubriques. Codes that already exist are left alone. */
  installDefaults: endpoint({
    id: 'rubriques.installDefaults',
    method: 'POST',
    path: '/api/v1/payroll-rubriques/install-defaults',
    access: manageRubriques,
    response: z.object({ created: z.int() }),
    idempotent: true,
  }),
  /** Computes a formula on the example employee, while it is being typed. */
  tryFormula: endpoint({
    id: 'rubriques.tryFormula',
    method: 'POST',
    path: '/api/v1/payroll-rubriques/try-formula',
    access: manageRubriques,
    body: z.strictObject({ formula: z.string().max(500) }),
    response: z.object({
      result: decimalString.nullable(),
      error: z
        .object({ code: z.string(), position: z.int(), word: z.string().nullable() })
        .nullable(),
    }),
  }),
};

// Settings ----------------------------------------------------------------------------

export const overtimeTier = z.union([z.literal(50), z.literal(75), z.literal(100)]);
export const attendanceLayout = z.strictObject({
  /** `PUNCHES`: a line per passage at the clock. `DAYS`: a line per day with both times. */
  kind: z.enum(['PUNCHES', 'DAYS']),
  delimiter: z.enum([',', ';', '\t', '|']),
  hasHeader: z.boolean(),
  dateOrder: z.enum(['DMY', 'YMD', 'MDY']),
  /** Column numbers, from 0. */
  columns: z.strictObject({
    badge: z.int().min(0).max(60),
    /** `PUNCHES` may give date and time in one column. */
    date: z.int().min(0).max(60),
    time: z.int().min(0).max(60).nullable(),
    timeOut: z.int().min(0).max(60).nullable(),
  }),
});
export type AttendanceLayout = z.infer<typeof attendanceLayout>;
export const payrollSettings = z.strictObject({
  /** ISO weekdays: 5 is Friday. */
  restDays: z.array(z.int().min(1).max(7)).max(6),
  breakMinutes: z.int().min(0).max(240),
  lateToleranceMinutes: z.int().min(0).max(120),
  overtimeWeekday: overtimeTier,
  overtimeNight: overtimeTier,
  overtimeRestDay: overtimeTier,
  holidays: z.array(fiscalDate).max(200),
  /** The two employer numbers are changed with the company's other details. */
  cnasEmployerNumber: z.string().nullable(),
  cnasPaymentCentre: z.string().nullable(),
  cacobatphNumber: z.string().nullable(),
  /** 0 until the settings are saved for the first time. */
  version: z.int().nonnegative(),
});
export type PayrollSettings = z.infer<typeof payrollSettings>;

export const payrollSetup = {
  get: endpoint({
    id: 'payrollSettings.get',
    method: 'GET',
    path: '/api/v1/payroll-settings',
    access: { ...payroll, permission: 'payroll.attendance.read' },
    response: payrollSettings,
  }),
  update: endpoint({
    id: 'payrollSettings.update',
    method: 'PUT',
    path: '/api/v1/payroll-settings',
    access: { ...payroll, permission: 'payroll.settings.manage' },
    body: payrollSettings
      .omit({ cnasEmployerNumber: true, cacobatphNumber: true })
      .extend({ cnasPaymentCentre: digits(5, 'cnas_payment_centre') }),
    response: payrollSettings,
  }),
};

// Attendance --------------------------------------------------------------------------

export const attendanceDay = z.object({
  date: fiscalDate,
  /** What the calendar and the leave requests say about the day. */
  nature: z.enum(['WORK', 'REST', 'HOLIDAY', 'LEAVE', 'NOT_EMPLOYED']),
  leaveKind: leaveKind.nullable(),
  /** `HH:MM` in Algiers. */
  checkIn: z.string().nullable(),
  checkOut: z.string().nullable(),
  workedHours: decimalString,
  overtime50: decimalString,
  overtime75: decimalString,
  overtime100: decimalString,
  absenceHours: decimalString,
  absenceReason: z.string().nullable(),
  anomaly: z.enum(['MISSING_PUNCH']).nullable(),
  corrected: z.boolean(),
  recorded: z.boolean(),
});
export type AttendanceDay = z.infer<typeof attendanceDay>;
export const attendanceRow = z.object({
  employeeId: uuid,
  code: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  jobTitle: z.string().nullable(),
  days: z.array(attendanceDay),
  totals: z.object({
    workedDays: decimalString,
    workedHours: decimalString,
    overtime: decimalString,
    absenceHours: decimalString,
    leaveDays: decimalString,
    anomalies: z.int(),
  }),
});
export type AttendanceRow = z.infer<typeof attendanceRow>;
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time');
export const attendanceRejection = z.object({
  line: z.int(),
  content: z.string(),
  code: z.enum([
    'UNKNOWN_BADGE',
    'BAD_DATE',
    'BAD_TIME',
    'OUT_OF_PERIOD',
    'NOT_EMPLOYED',
    'MISSING_COLUMN',
    'KEPT_CORRECTION',
  ]),
});
export const attendancePreview = z.object({
  layout: attendanceLayout,
  /** The first lines as cells, so the person can point at the columns. */
  sample: z.array(z.array(z.string())),
  period: z.object({ from: fiscalDate, to: fiscalDate }).nullable(),
  rows: z.int(),
  days: z.int(),
  employees: z.int(),
  missingPunches: z.int(),
  rejections: z.array(attendanceRejection),
  rejected: z.int(),
  /** They have a badge, but the file does not name them. They stay paid for the month. */
  silent: z.array(z.object({ employeeId: uuid, name: z.string() })),
});
export type AttendancePreview = z.infer<typeof attendancePreview>;
export const attendanceImport = z.object({
  id: uuid,
  fileName: z.string(),
  from: fiscalDate,
  to: fiscalDate,
  rows: z.int(),
  rejected: z.int(),
  importedBy: z.string().nullable(),
  importedAt: instant,
});
const importBody = z.strictObject({
  fileName: z.string().trim().min(1).max(255),
  content: z.string().min(1).max(1_500_000),
  month: payPeriod,
  /** Empty: guessed from the file, then from the last import. */
  layout: attendanceLayout.optional(),
});
const manageAttendance = { ...payroll, permission: 'payroll.attendance.manage' } as const;

export const attendance = {
  month: endpoint({
    id: 'attendance.month',
    method: 'GET',
    path: '/api/v1/attendance',
    access: { ...payroll, permission: 'payroll.attendance.read' },
    query: z.strictObject({ month: payPeriod }),
    response: z.object({
      month: payPeriod,
      rows: z.array(attendanceRow),
      imports: z.array(attendanceImport),
      /** The payroll of the month is validated: changes will need a correcting run. */
      payrollValidated: z.boolean(),
    }),
  }),
  correct: endpoint({
    id: 'attendance.correct',
    method: 'PUT',
    path: '/api/v1/attendance/:employeeId/:date',
    access: manageAttendance,
    params: z.strictObject({ employeeId: uuid, date: fiscalDate }),
    body: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('PRESENT'), checkIn: clock, checkOut: clock }),
      z.strictObject({
        kind: z.literal('ABSENT'),
        hours: positiveDecimalString.optional(),
        reason: z.string().trim().min(2).max(120),
      }),
      /** Forgets the record: the day counts as worked. */
      z.strictObject({ kind: z.literal('CLEAR') }),
    ]),
    response: attendanceDay,
  }),
  preview: endpoint({
    id: 'attendance.preview',
    method: 'POST',
    path: '/api/v1/attendance-imports/preview',
    access: manageAttendance,
    body: importBody,
    response: attendancePreview,
  }),
  import: endpoint({
    id: 'attendance.import',
    method: 'POST',
    path: '/api/v1/attendance-imports',
    access: manageAttendance,
    body: importBody.extend({ layout: attendanceLayout }),
    response: attendanceImport.extend({ days: z.int(), missingPunches: z.int() }),
    status: 201,
  }),
};

// Payroll runs ------------------------------------------------------------------------

export const payrollRunStatus = z.enum(['DRAFT', 'CALCULATED', 'VALIDATED', 'DISCARDED']);
export const payrollTotals = z.object({
  gross: decimalString,
  employeeContributions: decimalString,
  employerContributions: decimalString,
  irg: decimalString,
  otherDeductions: decimalString,
  net: decimalString,
  /** Gross and employer contributions. */
  cost: decimalString,
});
export const payrollRunSummary = z.object({
  id: uuid,
  period: payPeriod,
  runNo: z.int(),
  status: payrollRunStatus,
  /** Set on a run that corrects a validated one. Its amounts are differences. */
  correctsId: uuid.nullable(),
  slips: z.int(),
  totals: payrollTotals,
  validatedAt: instant.nullable(),
  validatedBy: z.string().nullable(),
  sequenceNo: z.string().nullable(),
  recordHash: z.string().nullable(),
  version,
});
export type PayrollRunSummary = z.infer<typeof payrollRunSummary>;
export const payslipSummary = z.object({
  id: uuid,
  employeeId: uuid,
  code: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  jobTitle: z.string().nullable(),
  workedDays: decimalString,
  absenceHours: decimalString,
  gross: decimalString,
  employeeContributions: decimalString,
  irg: decimalString,
  otherDeductions: decimalString,
  net: decimalString,
  /** Net of the month before, to notice what changed. */
  previousNet: decimalString.nullable(),
});
export type PayslipSummary = z.infer<typeof payslipSummary>;
export const payrollRun = payrollRunSummary.extend({
  payslips: z.array(payslipSummary),
  issues: z.array(hrIssue),
  ruleset: z.object({ code: z.string(), version: z.int() }),
});
export type PayrollRun = z.infer<typeof payrollRun>;

export const payslipLine = z.object({
  code: z.string(),
  label: z.string(),
  labelAr: z.string().nullable(),
  kind: payItemKind,
  /** `STATUTORY`: contributions and tax, computed from the legal ruleset. */
  origin: z.enum(['RUBRIQUE', 'STATUTORY', 'ADVANCE']),
  base: decimalString.nullable(),
  rate: decimalString.nullable(),
  units: decimalString.nullable(),
  amount: decimalString,
});
export type PayslipLine = z.infer<typeof payslipLine>;
export const payslip = z.object({
  id: uuid,
  runId: uuid,
  period: payPeriod,
  status: payrollRunStatus,
  isCorrection: z.boolean(),
  employer: z.object({
    legalName: z.string(),
    legalNameAr: z.string().nullable(),
    address: z.string(),
    nif: z.string(),
    cnasEmployerNumber: z.string().nullable(),
  }),
  employee: z.object({
    id: uuid,
    code: z.string(),
    name: z.string(),
    nameAr: z.string().nullable(),
    jobTitle: z.string().nullable(),
    department: z.string().nullable(),
    classification: z.string().nullable(),
    socialSecurityNo: z.string().nullable(),
    hiredOn: fiscalDate,
    maritalStatus: maritalStatus.nullable(),
    dependentChildren: z.int(),
    bankName: z.string().nullable(),
    account: z.string().nullable(),
  }),
  workedDays: decimalString,
  workedHours: decimalString,
  absenceHours: decimalString,
  lines: z.array(payslipLine),
  gross: decimalString,
  contributionBase: decimalString,
  employeeContributions: decimalString,
  employerContributions: decimalString,
  irgBase: decimalString,
  irg: decimalString,
  otherDeductions: decimalString,
  net: decimalString,
  netInWordsFr: z.string().nullable(),
  /** How the tax was found: slices, reduction, low-pay formula, bonuses, arrears. */
  tax: z.object({
    monthlyBase: decimalString,
    slices: decimalString,
    abatement: decimalString,
    smoothed: z.boolean(),
    monthly: decimalString,
    occasionalBase: decimalString,
    occasional: decimalString,
    backPayBase: decimalString,
    backPay: decimalString,
  }),
  /** Validated months of the year up to this one, this one included. */
  yearToDate: z.object({ gross: decimalString, irg: decimalString, net: decimalString }),
  leaveBalance: leaveBalance.nullable(),
  ruleset: z.object({ code: z.string(), version: z.int() }),
  validatedAt: instant.nullable(),
  recordHash: z.string().nullable(),
});
export type Payslip = z.infer<typeof payslip>;

const readRuns = { ...payroll, permission: 'payroll.salary.read' } as const;
const manageRuns = { ...payroll, permission: 'payroll.run.manage' } as const;

export const payrollRuns = {
  list: endpoint({
    id: 'payrollRuns.list',
    method: 'GET',
    path: '/api/v1/payroll-runs',
    access: readRuns,
    query: z.strictObject({ year }),
    response: z.object({
      items: z.array(payrollRunSummary),
      /** The month to prepare next. */
      next: payPeriod,
      employees: z.int(),
    }),
  }),
  get: endpoint({
    id: 'payrollRuns.get',
    method: 'GET',
    path: '/api/v1/payroll-runs/:id',
    access: readRuns,
    params: idParams,
    response: payrollRun,
  }),
  /** Computes every payslip of the month. A second run of a validated month corrects it. */
  prepare: endpoint({
    id: 'payrollRuns.prepare',
    method: 'POST',
    path: '/api/v1/payroll-runs',
    access: manageRuns,
    body: z.strictObject({ month: payPeriod }),
    response: payrollRun,
    status: 201,
    idempotent: true,
  }),
  recalculate: endpoint({
    id: 'payrollRuns.recalculate',
    method: 'POST',
    path: '/api/v1/payroll-runs/:id/recalculate',
    access: manageRuns,
    params: idParams,
    body: z.strictObject({ version }),
    response: payrollRun,
  }),
  discard: endpoint({
    id: 'payrollRuns.discard',
    method: 'POST',
    path: '/api/v1/payroll-runs/:id/discard',
    access: manageRuns,
    params: idParams,
    body: z.strictObject({ version }),
    response: noContent,
    status: 204,
  }),
  /** Freezes the payslips, chains the run and sends its IRG to the G50. */
  validate: endpoint({
    id: 'payrollRuns.validate',
    method: 'POST',
    path: '/api/v1/payroll-runs/:id/validate',
    access: { ...payroll, permission: 'payroll.run.validate' },
    params: idParams,
    /** The total on screen. A different one means that something changed since. */
    body: z.strictObject({ version, net: signedAmount }),
    response: payrollRun,
    idempotent: true,
  }),
  /** Net pay per account, for the bank or for Algérie Poste. */
  transfers: endpoint({
    id: 'payrollRuns.transfers',
    method: 'GET',
    path: '/api/v1/payroll-runs/:id/transfers',
    access: readRuns,
    params: idParams,
    response: z.object({ total: decimalString, count: z.int(), issues: z.array(hrIssue) }),
  }),
  transferFile: endpoint({
    id: 'payrollRuns.transferFile',
    method: 'GET',
    path: '/api/v1/payroll-runs/:id/transfers/file',
    access: { ...readRuns, allowedUntil: 'ARCHIVED' },
    params: idParams,
    response: fileAnswer,
    download: true,
  }),
};
export const payslips = {
  get: endpoint({
    id: 'payslips.get',
    method: 'GET',
    path: '/api/v1/payslips/:id',
    access: readRuns,
    params: idParams,
    response: payslip,
  }),
};

// Declarations ------------------------------------------------------------------------

export const monthlyContributions = z.object({
  period: payPeriod,
  /** Validated payslips of the month, corrections included. */
  validated: z.boolean(),
  /** Null until the legal ruleset of the year is published. */
  dueOn: fiscalDate.nullable(),
  headcount: z.int(),
  entries: z.int(),
  exits: z.int(),
  lines: z.array(
    z.object({
      fund: contributionFund,
      scheme: z.string(),
      headcount: z.int(),
      base: decimalString,
      employeeRate: decimalString.nullable(),
      employerRate: decimalString.nullable(),
      employee: decimalString,
      employer: decimalString,
      total: decimalString,
    }),
  ),
  irg: decimalString,
  total: decimalString,
});
export type MonthlyContributions = z.infer<typeof monthlyContributions>;
export const hrDeclarationKind = z.enum(['CNAS_MONTHLY', 'CACOBATPH', 'DAS', 'ATS', 'IRG']);
export const hrDeclaration = z.object({
  id: uuid,
  kind: hrDeclarationKind,
  period: z.string(),
  employeeName: z.string().nullable(),
  fileName: z.string(),
  createdAt: instant,
  createdBy: z.string().nullable(),
});
export type ProducedFile = z.infer<typeof hrDeclaration>;
export const dasRow = z.object({
  employeeId: uuid,
  code: z.string(),
  name: z.string(),
  socialSecurityNo: z.string().nullable(),
  /** Four quarters, then the year. */
  quarters: z.array(z.object({ days: decimalString, amount: decimalString })).length(4),
  total: decimalString,
  irg: decimalString,
});
export const das = z.object({
  year: z.int(),
  fund: contributionFund,
  rows: z.array(dasRow),
  total: decimalString,
  headcount: z.int(),
  dueOn: fiscalDate.nullable(),
  monthsValidated: z.array(month),
  issues: z.array(hrIssue),
});
export type Das = z.infer<typeof das>;
export const ats = z.object({
  employee: employeeSummary.pick({
    id: true,
    code: true,
    lastName: true,
    firstName: true,
    jobTitle: true,
    hiredOn: true,
  }),
  birthDate: fiscalDate.nullable(),
  socialSecurityNo: z.string().nullable(),
  employer: payslip.shape.employer,
  lastWorkedOn: fiscalDate,
  resumedOn: fiscalDate.nullable(),
  /** The twelve months before the stoppage, the latest last. */
  months: z.array(
    z.object({
      period: payPeriod,
      days: decimalString,
      hours: decimalString,
      base: decimalString,
      employeeShare: decimalString,
      /** No validated payslip for that month. */
      missing: z.boolean(),
    }),
  ),
  totals: z.object({
    days: decimalString,
    hours: decimalString,
    base: decimalString,
    employeeShare: decimalString,
  }),
  issues: z.array(hrIssue),
});
export type Ats = z.infer<typeof ats>;
const dasQuery = z.strictObject({ year, fund: contributionFund });
const atsQuery = z.strictObject({
  employeeId: uuid,
  lastWorkedOn: fiscalDate,
  resumedOn: fiscalDate.optional(),
});
/** One entry per file. Each is then fetched with `download`. */
const produced = z.object({ items: z.array(hrDeclaration) });
const readDeclarations = { ...payroll, permission: 'payroll.declaration.read' } as const;
const produce = {
  ...payroll,
  permission: 'payroll.declaration.export',
  allowedUntil: 'ARCHIVED',
} as const;

export const payrollDeclarations = {
  year: endpoint({
    id: 'payrollDeclarations.year',
    method: 'GET',
    path: '/api/v1/payroll-declarations',
    access: readDeclarations,
    query: z.strictObject({ year }),
    response: z.object({
      months: z.array(monthlyContributions),
      /** Training and apprenticeship, declared each half-year. */
      halfYears: z.array(
        z.object({
          half: z.union([z.literal(1), z.literal(2)]),
          base: decimalString,
          taxes: z.array(
            z.object({ scheme: z.string(), rate: decimalString, amount: decimalString }),
          ),
        }),
      ),
      produced: z.array(hrDeclaration),
    }),
  }),
  exportMonth: endpoint({
    id: 'payrollDeclarations.exportMonth',
    method: 'POST',
    path: '/api/v1/payroll-declarations/monthly',
    access: produce,
    body: z.strictObject({ month: payPeriod, fund: contributionFund }),
    response: produced,
    status: 201,
  }),
  das: endpoint({
    id: 'payrollDeclarations.das',
    method: 'GET',
    path: '/api/v1/payroll-declarations/das',
    access: readDeclarations,
    query: dasQuery,
    response: das,
  }),
  exportDas: endpoint({
    id: 'payrollDeclarations.exportDas',
    method: 'POST',
    path: '/api/v1/payroll-declarations/das',
    access: produce,
    body: dasQuery.extend({ complementary: z.boolean().default(false) }),
    response: produced,
    status: 201,
  }),
  ats: endpoint({
    id: 'payrollDeclarations.ats',
    method: 'GET',
    path: '/api/v1/payroll-declarations/ats',
    access: readDeclarations,
    query: atsQuery,
    response: ats,
  }),
  exportAts: endpoint({
    id: 'payrollDeclarations.exportAts',
    method: 'POST',
    path: '/api/v1/payroll-declarations/ats',
    access: produce,
    body: atsQuery,
    response: produced,
    status: 201,
  }),
  /** The file as it was produced that day. */
  download: endpoint({
    id: 'payrollDeclarations.download',
    method: 'GET',
    path: '/api/v1/payroll-declarations/:id/file',
    access: { ...readDeclarations, allowedUntil: 'ARCHIVED' },
    params: idParams,
    response: fileAnswer,
    download: true,
  }),
};
