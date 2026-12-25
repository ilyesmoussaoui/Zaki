import { D, Decimal, round4, sum, ZERO } from '@zaki/fiscal-engine';
import { datesOf, weekday, type IsoDate, type Period } from './calendar.js';

export type OvertimeTier = 50 | 75 | 100;
export interface TimeRules {
  readonly restDays: readonly number[];
  readonly breakMinutes: number;
  readonly lateToleranceMinutes: number;
  readonly overtimeWeekday: OvertimeTier;
  readonly overtimeNight: OvertimeTier;
  readonly overtimeRestDay: OvertimeTier;
  readonly holidays: ReadonlySet<IsoDate>;
}

export type LeaveKind = 'ANNUAL' | 'SICK' | 'MATERNITY' | 'UNPAID' | 'EXCEPTIONAL' | 'RECUPERATION';
export interface Leave {
  readonly kind: LeaveKind;
  readonly from: IsoDate;
  readonly to: IsoDate;
}
/** The employer pays these. Sick and maternity leave are paid by the CNAS. */
export const isPaidLeave = (kind: LeaveKind): boolean =>
  kind === 'ANNUAL' || kind === 'EXCEPTIONAL' || kind === 'RECUPERATION';

export interface Employment {
  readonly from: IsoDate;
  readonly to: IsoDate | null;
}
export type DayNature = 'WORK' | 'REST' | 'HOLIDAY' | 'LEAVE' | 'NOT_EMPLOYED';

export const isEmployed = (date: IsoDate, e: Employment): boolean =>
  date >= e.from && (e.to === null || date <= e.to);

/** A holiday or a rest day inside a leave is not a day of leave. */
export function natureOf(
  date: IsoDate,
  rules: Pick<TimeRules, 'restDays' | 'holidays'>,
  employment: Employment,
  leaves: readonly Leave[],
): { nature: DayNature; leave: LeaveKind | null } {
  if (!isEmployed(date, employment)) return { nature: 'NOT_EMPLOYED', leave: null };
  if (rules.restDays.includes(weekday(date))) return { nature: 'REST', leave: null };
  if (rules.holidays.has(date)) return { nature: 'HOLIDAY', leave: null };
  const leave = leaves.find((l) => date >= l.from && date <= l.to);
  return leave ? { nature: 'LEAVE', leave: leave.kind } : { nature: 'WORK', leave: null };
}

// One day ------------------------------------------------------------------------------

export interface DayCount {
  readonly workedHours: Decimal;
  readonly overtime50: Decimal;
  readonly overtime75: Decimal;
  readonly overtime100: Decimal;
  readonly absenceHours: Decimal;
}
/** Minutes from midnight. An end before the start is on the next day. */
export interface Interval {
  readonly start: number;
  readonly end: number;
}
const DAY = 24 * 60;
/** A shorter day has no lunch break to take off. */
const BREAK_AFTER = 6 * 60;
/** Night work, law 90-11 art. 27: from 21:00 to 05:00. */
const NIGHTS: readonly Interval[] = [
  { start: 0, end: 5 * 60 },
  { start: 21 * 60, end: 29 * 60 },
  { start: 45 * 60, end: 53 * 60 },
];

export const minutesOf = (time: string): number =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const hours = (minutes: number): Decimal => round4(D(String(minutes)).div(60));
const minutesIn = (value: Decimal): number => Number(value.times(60).toFixed(0));
const overlap = (a: Interval, b: Interval) =>
  Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/** Times of the day as intervals. Four or more passages give the real breaks. */
export function intervalsOf(punches: readonly string[]): Interval[] {
  const times = punches.map(minutesOf);
  const [first] = times;
  const last = times.at(-1);
  if (first === undefined || last === undefined || times.length < 2) return [];
  if (times.length >= 4 && times.length % 2 === 0) {
    return times.flatMap((start, i) => {
      const end = times[i + 1];
      return i % 2 === 0 && end !== undefined ? [{ start, end }] : [];
    });
  }
  return [{ start: first, end: last <= first ? last + DAY : last }];
}

export function countDay(
  intervals: readonly Interval[],
  /** Hours of a normal day in the contract. */
  dailyHours: Decimal,
  nature: DayNature,
  rules: TimeRules,
): DayCount {
  const span = intervals.reduce((total, i) => total + (i.end - i.start), 0);
  const pause = intervals.length === 1 && span > BREAK_AFTER ? rules.breakMinutes : 0;
  const worked = Math.max(0, span - pause);
  const extra = { 50: 0, 75: 0, 100: 0 };
  let absence = 0;
  let counted = worked;

  if (nature === 'REST' || nature === 'HOLIDAY') {
    extra[rules.overtimeRestDay] += worked;
  } else if (nature === 'WORK') {
    const due = minutesIn(dailyHours);
    if (Math.abs(worked - due) <= rules.lateToleranceMinutes) {
      counted = due;
    } else if (worked < due) {
      absence = due - worked;
    } else {
      // The last minutes of the day are the extra ones; those after 21:00 are night work.
      const over = worked - due;
      const end = intervals.at(-1)?.end ?? 0;
      const tail = { start: end - over, end };
      const night = NIGHTS.reduce((total, n) => total + overlap(tail, n), 0);
      extra[rules.overtimeNight] += night;
      extra[rules.overtimeWeekday] += over - night;
    }
  }
  return {
    workedHours: hours(counted),
    overtime50: hours(extra[50]),
    overtime75: hours(extra[75]),
    overtime100: hours(extra[100]),
    absenceHours: hours(absence),
  };
}

// One month ----------------------------------------------------------------------------

export interface DayRecord extends DayCount {
  readonly date: IsoDate;
  readonly missingPunch: boolean;
}
export interface MonthTime {
  /** 1 for a whole month in the company. */
  readonly presence: Decimal;
  /** Working days in the company, less unpaid absences. Holidays and paid leave count. */
  readonly paidDays: Decimal;
  /** Days really at work. */
  readonly attendedDays: Decimal;
  readonly workedHours: Decimal;
  readonly absenceHours: Decimal;
  readonly overtime50: Decimal;
  readonly overtime75: Decimal;
  readonly overtime100: Decimal;
  readonly leaveDays: Decimal;
  readonly missingPunches: number;
}

/**
 * Attendance is optional: a working day without a record was worked. Only what is recorded,
 * or an unpaid leave, takes pay away.
 */
export function countMonth(
  month: Period,
  employment: Employment,
  dailyHours: Decimal,
  rules: TimeRules,
  leaves: readonly Leave[],
  records: readonly DayRecord[],
): MonthTime {
  const byDate = new Map(records.map((r) => [r.date, r]));
  let workingDays = 0;
  let employedDays = 0;
  let attended = 0;
  let leaveDays = 0;
  let missingPunches = 0;
  const worked: Decimal[] = [];
  const absent: Decimal[] = [];
  const extra: DayRecord[] = [];
  for (const date of datesOf(month)) {
    const isRest = rules.restDays.includes(weekday(date));
    if (!isRest) workingDays += 1;
    const { nature, leave } = natureOf(date, rules, employment, leaves);
    if (nature === 'NOT_EMPLOYED') continue;
    if (!isRest) employedDays += 1;
    const record = byDate.get(date);
    if (record?.missingPunch) missingPunches += 1;
    if (record) extra.push(record);
    if (nature === 'LEAVE') {
      leaveDays += 1;
      if (leave && !isPaidLeave(leave)) absent.push(dailyHours);
      continue;
    }
    if (nature === 'WORK') {
      const missed = Decimal.min(record?.absenceHours ?? ZERO, dailyHours);
      absent.push(missed);
      if (missed.lt(dailyHours)) attended += 1;
      worked.push(record && !record.missingPunch ? record.workedHours : dailyHours);
    } else if (record && !record.workedHours.isZero()) {
      attended += 1;
      worked.push(record.workedHours);
    }
  }
  const count = (n: number) => D(String(n));
  const absenceHours = sum(absent);
  return {
    presence:
      employedDays === workingDays ? D('1') : round4(count(employedDays).div(workingDays || 1)),
    paidDays: round4(
      Decimal.max(
        ZERO,
        count(employedDays).minus(dailyHours.isZero() ? 0 : absenceHours.div(dailyHours)),
      ),
    ),
    attendedDays: count(attended),
    workedHours: sum(worked),
    absenceHours,
    overtime50: sum(extra.map((r) => r.overtime50)),
    overtime75: sum(extra.map((r) => r.overtime75)),
    overtime100: sum(extra.map((r) => r.overtime100)),
    leaveDays: count(leaveDays),
    missingPunches,
  };
}

/** 173.33 hours a month make 8 hours a day, five days a week. */
export const dailyHoursOf = (monthlyHours: Decimal, restDays: readonly number[]): Decimal =>
  monthlyHours
    .times(12)
    .div(52)
    .div(7 - restDays.length)
    .toDecimalPlaces(2);
