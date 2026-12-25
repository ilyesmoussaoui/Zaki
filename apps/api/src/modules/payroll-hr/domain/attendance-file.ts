import { ZERO, type Decimal } from '@zaki/fiscal-engine';
import { datesBetween, isDate, periodOf, type IsoDate, type Period } from './calendar.js';
import {
  countDay,
  intervalsOf,
  minutesOf,
  natureOf,
  type DayCount,
  type Employment,
  type Leave,
  type TimeRules,
} from './time.js';

/**
 * Attendance clocks each export their own CSV. A layout says which column holds what; it is
 * guessed for the first file, shown to the person, then kept for the next one.
 */
export type Delimiter = ',' | ';' | '\t' | '|';
export type DateOrder = 'DMY' | 'YMD' | 'MDY';
export interface Layout {
  /** `PUNCHES`: a line per passage at the clock. `DAYS`: a line per day with both times. */
  readonly kind: 'PUNCHES' | 'DAYS';
  readonly delimiter: Delimiter;
  readonly hasHeader: boolean;
  readonly dateOrder: DateOrder;
  readonly columns: {
    readonly badge: number;
    readonly date: number;
    readonly time: number | null;
    readonly timeOut: number | null;
  };
}

export type RejectionCode =
  | 'UNKNOWN_BADGE'
  | 'BAD_DATE'
  | 'BAD_TIME'
  | 'OUT_OF_PERIOD'
  | 'NOT_EMPLOYED'
  | 'MISSING_COLUMN'
  | 'KEPT_CORRECTION';
export interface Rejection {
  readonly line: number;
  readonly content: string;
  readonly code: RejectionCode;
}

// Reading ------------------------------------------------------------------------------

interface SourceLine {
  /** As a text editor counts them, from 1. */
  readonly number: number;
  readonly text: string;
}
const linesOf = (content: string): SourceLine[] =>
  content
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .map((text, index) => ({ number: index + 1, text }))
    .filter(({ text }) => text.trim() !== '');

export function cellsOf(line: string, delimiter: Delimiter): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line.charAt(i);
    if (char === '"' && quoted && line[i + 1] === '"') {
      cell += '"';
      i += 1;
    } else if (char === '"') quoted = !quoted;
    else if (char === delimiter && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else cell += char;
  }
  return [...cells, cell.trim()];
}

const DATE = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T]+(.+))?$/;
const TIME = /^(\d{1,2})[:hH](\d{2})(?::\d{2}(?:\.\d+)?)?\s*([AaPp][Mm])?$/;

export function readTime(text: string): string | null {
  const match = TIME.exec(text.trim());
  if (!match) return null;
  const [, hour = '', minute = '', half] = match;
  let h = Number(hour);
  if (half) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (half.toLowerCase() === 'pm' ? 12 : 0);
  }
  if (h > 23 || Number(minute) > 59) return null;
  return `${String(h).padStart(2, '0')}:${minute}`;
}

/** `null` when the text is not a date in that order. */
export function readDate(
  text: string,
  order: DateOrder,
): { date: IsoDate; rest: string | null } | null {
  const match = DATE.exec(text.trim());
  if (!match) return null;
  const [, a = '', b = '', c = '', rest = null] = match;
  const [y, m, d] = order === 'YMD' ? [a, b, c] : order === 'DMY' ? [c, b, a] : [c, a, b];
  const year = y.length === 2 ? `20${y}` : y;
  const date = `${year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isDate(date) ? { date, rest } : null;
}

const badgeKey = (badge: string): string =>
  badge
    .trim()
    .toUpperCase()
    .replace(/^0+(?=\d)/, '');

// Guessing -----------------------------------------------------------------------------

const DELIMITERS: readonly Delimiter[] = [';', '\t', '|', ','];
const SAMPLE = 40;
const BADGE_NAMES = /badge|matricule|user|enroll|pin|^ac|^id$|^code|بطاقة|رقم/i;

/** The most likely layout. The person sees the result before anything is saved. */
export function guessLayout(content: string, badges: ReadonlySet<string>): Layout {
  const lines = linesOf(content).slice(0, SAMPLE);
  const width = (delimiter: Delimiter) => {
    const widths = lines.map((l) => cellsOf(l.text, delimiter).length).sort((a, b) => a - b);
    return widths[Math.floor(widths.length / 2)] ?? 1;
  };
  let delimiter: Delimiter = ';';
  for (const candidate of DELIMITERS)
    if (width(candidate) > width(delimiter)) delimiter = candidate;

  const rows = lines.map((l) => cellsOf(l.text, delimiter));
  const [first = []] = rows;
  const hasHeader = !first.some((cell) => DATE.test(cell));
  const body = hasHeader ? rows.slice(1) : rows;
  const columns = [...Array(width(delimiter)).keys()];
  const share = (column: number, test: (cell: string) => boolean) =>
    body.filter((row) => test(row[column] ?? '')).length;
  const best = (test: (cell: string) => boolean, among = columns): number | null => {
    let winner: { column: number; score: number } | null = null;
    for (const column of among) {
      const score = share(column, test);
      if (score > (winner?.score ?? 0)) winner = { column, score };
    }
    return winner?.column ?? null;
  };

  const date = best((cell) => DATE.test(cell)) ?? 1;
  const parts = body.flatMap((row) => {
    const match = DATE.exec(row[date] ?? '');
    return match ? [match] : [];
  });
  const dateOrder: DateOrder = parts.some((p) => p[1]?.length === 4)
    ? 'YMD'
    : parts.some((p) => Number(p[2]) > 12)
      ? 'MDY'
      : 'DMY';
  const times = columns.filter(
    (c) => c !== date && share(c, (cell) => readTime(cell) !== null) > body.length / 2,
  );
  const others = columns.filter((c) => c !== date && !times.includes(c));
  const named = others.find((c) => hasHeader && BADGE_NAMES.test(first[c] ?? ''));
  const known = new Set([...badges].map(badgeKey));
  const badge = best((cell) => known.has(badgeKey(cell)), others) ?? named ?? others[0] ?? 0;
  const [time = null, timeOut = null] = times;
  return {
    kind: time !== null && timeOut !== null ? 'DAYS' : 'PUNCHES',
    delimiter,
    hasHeader,
    dateOrder,
    columns: { badge, date, time, timeOut },
  };
}

export const sampleOf = (content: string, delimiter: Delimiter, count = 8): string[][] =>
  linesOf(content)
    .slice(0, count)
    .map((l) => cellsOf(l.text, delimiter).slice(0, 24));

// From lines to days -------------------------------------------------------------------

export interface ClockedEmployee {
  readonly id: string;
  readonly badge: string;
  readonly employment: Employment;
  readonly dailyHours: Decimal;
  readonly leaves: readonly Leave[];
  /** Days that somebody corrected by hand. The file never overwrites them. */
  readonly correctedDays: ReadonlySet<IsoDate>;
}
export interface ImportedDay extends DayCount {
  readonly employeeId: string;
  readonly date: IsoDate;
  readonly checkIn: string | null;
  readonly checkOut: string | null;
  /** The shift ends on the next day. */
  readonly endsNextDay: boolean;
  readonly missingPunch: boolean;
}
export interface AttendanceFile {
  readonly period: { readonly from: IsoDate; readonly to: IsoDate } | null;
  /** Lines with data, the header left out. */
  readonly rows: number;
  readonly days: readonly ImportedDay[];
  readonly rejections: readonly Rejection[];
  readonly present: readonly string[];
  /** They have a badge, but the file does not name them. They stay paid for the month. */
  readonly silent: readonly string[];
}

interface Entry {
  readonly line: SourceLine;
  readonly times: readonly string[];
}

/** Somebody who presses the finger twice made one passage. */
const DOUBLE_MINUTES = 2;
const distinct = (times: readonly string[]): string[] =>
  [...times].sort().reduce<string[]>((kept, time) => {
    const last = kept.at(-1);
    return last !== undefined && minutesOf(time) - minutesOf(last) <= DOUBLE_MINUTES
      ? kept
      : [...kept, time];
  }, []);

export function readAttendance(
  content: string,
  layout: Layout,
  month: Period,
  employees: readonly ClockedEmployee[],
  rules: TimeRules,
): AttendanceFile {
  const { columns } = layout;
  const byBadge = new Map(employees.map((e) => [badgeKey(e.badge), e]));
  const rejections: Rejection[] = [];
  const punches = new Map<string, Map<IsoDate, Entry>>();
  const lines = linesOf(content).slice(layout.hasHeader ? 1 : 0);
  const dates: IsoDate[] = [];

  for (const line of lines) {
    const reject = (code: RejectionCode) =>
      rejections.push({ line: line.number, content: line.text.slice(0, 200), code });
    const cells = cellsOf(line.text, layout.delimiter);
    const badge = cells[columns.badge];
    const dateCell = cells[columns.date];
    if (!badge || !dateCell) {
      reject('MISSING_COLUMN');
      continue;
    }
    const day = readDate(dateCell, layout.dateOrder);
    if (!day) {
      reject('BAD_DATE');
      continue;
    }
    if (periodOf(day.date) !== month) {
      reject('OUT_OF_PERIOD');
      continue;
    }
    const employee = byBadge.get(badgeKey(badge));
    if (!employee) {
      reject('UNKNOWN_BADGE');
      continue;
    }
    if (day.date < employee.employment.from || day.date > (employee.employment.to ?? day.date)) {
      reject('NOT_EMPLOYED');
      continue;
    }
    // In a file by day, an empty cell is a passage that was forgotten, not an error.
    const raw =
      layout.kind === 'DAYS'
        ? [columns.time, columns.timeOut].flatMap((c) => (c === null ? [] : [cells[c] ?? '']))
        : [columns.time === null ? (day.rest ?? '') : (cells[columns.time] ?? '')];
    const filled = layout.kind === 'DAYS' ? raw.filter((cell) => cell !== '') : raw;
    const times = filled.flatMap((cell) => readTime(cell) ?? []);
    if (times.length < filled.length) {
      reject('BAD_TIME');
      continue;
    }
    dates.push(day.date);
    const mine = punches.get(employee.id) ?? new Map<IsoDate, Entry>();
    const known = mine.get(day.date);
    mine.set(day.date, { line: known?.line ?? line, times: [...(known?.times ?? []), ...times] });
    punches.set(employee.id, mine);
  }

  dates.sort();
  const from = dates[0];
  const to = dates.at(-1);
  if (from === undefined || to === undefined) {
    return {
      period: null,
      rows: lines.length,
      days: [],
      rejections,
      present: [],
      silent: employees.map((e) => e.id),
    };
  }

  const days: ImportedDay[] = [];
  for (const employee of employees) {
    const mine = punches.get(employee.id);
    if (!mine) continue;
    for (const date of datesBetween(from, to)) {
      const { nature } = natureOf(date, rules, employee.employment, employee.leaves);
      if (nature === 'NOT_EMPLOYED') continue;
      const entry = mine.get(date);
      if (employee.correctedDays.has(date)) {
        if (entry) {
          rejections.push({
            line: entry.line.number,
            content: entry.line.text.slice(0, 200),
            code: 'KEPT_CORRECTION',
          });
        }
        continue;
      }
      // A file by day may end a shift after midnight, so its order is kept.
      const times = layout.kind === 'DAYS' ? (entry?.times ?? []) : distinct(entry?.times ?? []);
      if (times.length === 0 && nature !== 'WORK') continue;
      const [checkIn = null] = times;
      const missingPunch = times.length === 1;
      const checkOut = times.length > 1 ? (times.at(-1) ?? null) : null;
      days.push({
        employeeId: employee.id,
        date,
        checkIn,
        checkOut,
        endsNextDay: checkIn !== null && checkOut !== null && checkOut <= checkIn,
        missingPunch,
        ...(missingPunch
          ? countFull(nature === 'WORK' ? employee.dailyHours : null, rules)
          : countDay(intervalsOf(times), employee.dailyHours, nature, rules)),
      });
    }
  }
  return {
    period: { from, to },
    rows: lines.length,
    days,
    rejections: rejections.sort((a, b) => a.line - b.line),
    present: employees.filter((e) => punches.has(e.id)).map((e) => e.id),
    silent: employees.filter((e) => !punches.has(e.id)).map((e) => e.id),
  };
}

/** One passage only: the day is taken as a normal one, and reported. */
export function countFull(dailyHours: Decimal | null, rules: TimeRules): DayCount {
  const none = countDay([], ZERO, 'REST', rules);
  return dailyHours ? { ...none, workedHours: dailyHours } : none;
}
