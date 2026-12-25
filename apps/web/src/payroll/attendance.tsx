import { api, type api as Api } from '@zaki/contracts';
import { formatQuantity, parseDecimalInput } from '@zaki/i18n';
import {
  AmountField,
  Button,
  buttonClass,
  cx,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  InstantText,
  Link,
  LoadingLine,
  Notice,
  PageHead,
  Quantity,
  SearchField,
  Segmented,
  TextField,
  useShortcuts,
} from '@zaki/ui';
import { memo, useDeferredValue, useState, type KeyboardEvent } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isPositive, isZero, multiply, quotient, round } from '../decimal.js';
import { fold } from '../messages.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { ImportAttendance } from './attendance-import.js';
import { PayrollDesk, useFirst } from './frame.js';
import { Stepper, useArrows } from '../shared/months.js';
import { useT } from './messages.js';
import { PERIOD, shiftMonth, thisMonth, today, useCalendar } from '../shared/calendar.js';

const HOME = '/payroll/attendance';

export function Attendance() {
  const [importing, asked] = useRoute(`${HOME}/import/:month`);
  const [, params] = useRoute(`${HOME}/:month`);
  const month = asked?.month ?? params?.month;
  const period = month && PERIOD.test(month) ? month : thisMonth();
  return (
    <PayrollDesk>
      {importing ? <ImportAttendance key={period} month={period} /> : <MonthGrid month={period} />}
    </PayrollDesk>
  );
}

type Day = Api.AttendanceDay;
type Kind = 'off' | 'rest' | 'holiday' | 'leave' | 'absent' | 'late' | 'odd' | 'worked' | 'none';

/** The one thing to see about a day, the most urgent first. */
export function kindOf(day: Day): Kind {
  if (day.nature === 'NOT_EMPLOYED') return 'off';
  if (day.anomaly) return 'odd';
  if (isPositive(day.absenceHours)) return isPositive(day.workedHours) ? 'late' : 'absent';
  if (isPositive(day.workedHours)) return 'worked';
  if (day.nature === 'LEAVE') return 'leave';
  if (day.nature === 'HOLIDAY') return 'holiday';
  if (day.nature === 'REST') return 'rest';
  return 'none';
}
const LOOK: Record<Kind, string> = {
  off: 'bg-rule2',
  rest: 'bg-well text-ink3',
  holiday: 'bg-well text-ink2',
  leave: 'bg-carbon-wash text-carbon',
  absent: 'bg-stamp-wash font-semibold text-stamp',
  late: 'text-stamp',
  odd: 'bg-warn-wash font-semibold text-warn',
  worked: '',
  none: 'text-ink3',
};
const overtimeOf = (day: Day) =>
  isPositive(day.overtime50) || isPositive(day.overtime75) || isPositive(day.overtime100);
/** To the tenth of an hour, which is all a cell can hold. The day itself shows the times. */
const tenth = (hours: string) => formatQuantity(quotient(round(multiply(hours, '10'), 0), '10'));

function MonthGrid({ month }: { month: string }) {
  const t = useT();
  const [, navigate] = useLocation();
  const calendar = useCalendar();
  const { can } = useSession();
  const query = useApi(api.attendance.month, { query: { month } }, { keepPrevious: true });
  const [typed, setTyped] = useState('');
  const [only, setOnly] = useState<'all' | 'odd' | 'absent'>('all');
  const [open, setOpen] = useState<{ row: Api.AttendanceRow; day: Day } | null>(null);
  const words = fold(useDeferredValue(typed)).split(/\s+/).filter(Boolean);
  const data = query.data;
  const rows = data?.rows.filter((row) => {
    if (only === 'odd' && row.totals.anomalies === 0) return false;
    if (only === 'absent' && isZero(row.totals.absenceHours)) return false;
    const text = fold(`${row.code} ${row.name} ${row.nameAr ?? ''} ${row.jobTitle ?? ''}`);
    return words.every((word) => text.includes(word));
  });
  const list = useFirst(rows, 40);
  const go = (step: 1 | -1) => {
    navigate(`${HOME}/${shiftMonth(month, step)}`, { replace: true });
  };
  const arrows = useArrows();
  useShortcuts([
    {
      combo: arrows.before,
      label: t('month.before'),
      run: () => {
        go(-1);
      },
    },
    {
      combo: arrows.after,
      label: t('month.after'),
      run: () => {
        go(1);
      },
    },
  ]);
  const mayCorrect = can(api.attendance.correct);
  const odd = data?.rows.reduce((total, row) => total + row.totals.anomalies, 0) ?? 0;
  const last = data?.imports[0];
  const mayImport = can(api.attendance.import);

  return (
    <div className="flex-1 bg-sheet px-5 pt-4 pb-6">
      <PageHead
        title={t('page.payroll.attendance')}
        below={
          last && (
            <span className="text-ink2">
              {t('attendance.lastImport')} <bdi>{last.fileName}</bdi>,{' '}
              <InstantText value={last.importedAt} />
            </span>
          )
        }
        action={
          <Stepper
            label={
              <span className="block min-w-40 first-letter:uppercase">{calendar.month(month)}</span>
            }
            before={t('month.before')}
            after={t('month.after')}
            canGoOn={month < shiftMonth(thisMonth(), 1)}
            onStep={go}
          />
        }
      />
      <div className="mt-3 mb-3 flex flex-wrap items-center gap-3">
        <SearchField label={t('employee.search')} value={typed} onChange={setTyped} />
        <Segmented
          label={t('attendance.show')}
          value={only}
          options={[
            { value: 'all', label: t('attendance.all') },
            { value: 'odd', label: t('attendance.odd', { count: odd }) },
            { value: 'absent', label: t('attendance.absent') },
          ]}
          onChange={setOnly}
        />
      </div>
      {data?.payrollValidated && (
        <Notice className="mb-3" tone="info">
          {t('attendance.validated')}
        </Notice>
      )}
      {query.error ? (
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <LoadingLine active={query.isFetching} />
          {list.shown &&
            (list.shown.length === 0 ? (
              <EmptyState
                title={t(only === 'odd' ? 'attendance.noOdd' : 'employee.none')}
                action={
                  data?.rows.length === 0 && (
                    <Link href="/payroll/employees/new" className={buttonClass()}>
                      {t('employee.new')}
                    </Link>
                  )
                }
              />
            ) : (
              <Grid
                month={month}
                rows={list.shown}
                {...(mayCorrect
                  ? {
                      onOpen: (row: Api.AttendanceRow, day: Day) => {
                        setOpen({ row, day });
                      },
                    }
                  : {})}
              />
            ))}
          {list.more && (
            <Button className="mt-4" onClick={list.showMore}>
              {t('action.loadMore')}
            </Button>
          )}
          <Legend />
        </>
      )}
      {mayImport && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${HOME}/import/${month}`);
          }}
        >
          {t('import.open')}
        </PrimaryAction>
      )}
      {open && (
        <DayDialog
          row={open.row}
          day={open.day}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </div>
  );
}

function Legend() {
  const t = useT();
  return (
    <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-label text-ink2">
      {(['absent', 'late', 'odd', 'leave', 'holiday', 'rest', 'none'] as const).map((kind) => (
        <li key={kind} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cx(
              'figure grid size-5 place-items-center border border-rule2 text-[13px]',
              LOOK[kind],
            )}
          >
            {kind === 'late' ? '6' : kind === 'rest' ? '' : t(`cell.${kind}`)}
          </span>
          {t(`legend.${kind}`)}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span
          aria-hidden
          className="figure grid size-5 place-items-center border border-rule2 text-[13px] shadow-[inset_0_-3px_var(--carbon)]"
        >
          8
        </span>
        {t('legend.corrected')}
      </li>
    </ul>
  );
}

/** A month of everybody on one sheet, like the paper pointing sheets it replaces. */
function Grid({
  month,
  rows,
  onOpen,
}: {
  month: string;
  rows: readonly Api.AttendanceRow[];
  onOpen?: (row: Api.AttendanceRow, day: Day) => void;
}) {
  const t = useT();
  const { weekdayLetter } = useCalendar();
  const days = rows[0]?.days ?? [];
  const now = today();
  const move = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const place = event.target instanceof HTMLElement ? event.target.dataset.place : undefined;
    if (!place) return;
    const [row = 0, day = 0] = place.split(':').map(Number);
    const forward = document.documentElement.dir === 'rtl' ? -1 : 1;
    const steps: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -forward],
      ArrowRight: [0, forward],
    };
    const step = steps[event.key];
    if (!step || event.altKey) return;
    const next = event.currentTarget.querySelector<HTMLElement>(
      `[data-place="${row + step[0]}:${day + step[1]}"]`,
    );
    event.preventDefault();
    next?.focus();
  };
  return (
    <div className="relative overflow-x-auto" tabIndex={-1}>
      <table
        aria-label={`${t('page.payroll.attendance')} ${month}`}
        className="w-full table-fixed border-separate border-spacing-0"
        style={{ minInlineSize: 1180 }}
      >
        <colgroup>
          <col style={{ inlineSize: 196 }} />
          {days.map((day) => (
            <col key={day.date} />
          ))}
          <col style={{ inlineSize: 46 }} />
          <col style={{ inlineSize: 54 }} />
          <col style={{ inlineSize: 50 }} />
        </colgroup>
        <thead>
          <tr>
            <th className="sticky start-0 z-2 border-y border-ink bg-sheet text-start text-label font-medium text-ink2">
              {t('column.employee')}
            </th>
            {days.map((day) => (
              <th
                key={day.date}
                scope="col"
                className={cx(
                  'border-y border-ink py-0.5 text-center text-label leading-tight font-medium',
                  day.date === now ? 'bg-ink text-sheet' : 'text-ink2',
                )}
              >
                <span className="block text-[11px]">{weekdayLetter(day.date)}</span>
                <Figure>{Number(day.date.slice(8))}</Figure>
              </th>
            ))}
            {(['attendance.days', 'attendance.overtime', 'attendance.absence'] as const).map(
              (key) => (
                <th
                  key={key}
                  scope="col"
                  title={t(`${key}Long`)}
                  className="figure-cell border-y border-ink px-1 text-label font-medium text-ink2"
                >
                  {t(key)}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody onKeyDown={move}>
          {rows.map((row, index) => (
            <Row key={row.employeeId} row={row} index={index} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Row = memo(
  function Row({
    row,
    index,
    onOpen,
  }: {
    row: Api.AttendanceRow;
    index: number;
    onOpen: ((row: Api.AttendanceRow, day: Day) => void) | undefined;
  }) {
    const t = useT();
    const name = useNames();
    const calendar = useCalendar();
    const { totals } = row;
    const total = 'figure-cell border-b border-rule2 px-1 text-[14.5px]';
    return (
      <tr className="group">
        <th
          scope="row"
          className="sticky start-0 z-1 truncate border-b border-rule2 bg-sheet pe-2 text-start font-semibold group-focus-within:bg-carbon-wash"
        >
          <Link href={`/payroll/employees/${row.employeeId}`}>
            <bdi>{name(row.name, row.nameAr)}</bdi>
          </Link>
          {row.jobTitle && (
            <span className="block truncate text-label font-normal text-ink2">
              <bdi>{row.jobTitle}</bdi>
            </span>
          )}
        </th>
        {row.days.map((day, column) => {
          const kind = kindOf(day);
          const text =
            kind === 'worked' || kind === 'late'
              ? tenth(day.workedHours)
              : kind === 'off' || kind === 'rest'
                ? ''
                : t(`cell.${kind}`);
          const look = cx(
            'figure grid h-10 w-full place-items-center text-[13.5px]',
            LOOK[kind],
            overtimeOf(day) && 'font-semibold text-ok',
            day.corrected && 'shadow-[inset_0_-3px_var(--carbon)]',
          );
          return (
            <td key={day.date} className="border-s border-b border-rule2 p-0">
              {onOpen && kind !== 'off' ? (
                <button
                  type="button"
                  data-place={`${index}:${column}`}
                  tabIndex={column === 0 ? 0 : -1}
                  aria-label={`${row.name}, ${calendar.day(day.date)}, ${t(`legend.${kind}`)}${
                    kind === 'worked' || kind === 'late' ? ` ${tenth(day.workedHours)}` : ''
                  }`}
                  className={cx(look, '-outline-offset-2! hover:outline-1 hover:outline-ink3')}
                  onClick={() => {
                    onOpen(row, day);
                  }}
                >
                  {text}
                </button>
              ) : (
                <span className={look}>{text}</span>
              )}
            </td>
          );
        })}
        <td className={cx(total, 'border-s border-s-ink3')}>
          <Quantity value={totals.workedDays} />
        </td>
        <td className={cx(total, 'text-ok')}>
          {!isZero(totals.overtime) && <Figure>{tenth(totals.overtime)}</Figure>}
        </td>
        <td className={cx(total, 'text-stamp')}>
          {!isZero(totals.absenceHours) && <Figure>{tenth(totals.absenceHours)}</Figure>}
        </td>
      </tr>
    );
  },
  (before, after) =>
    before.row === after.row &&
    before.index === after.index &&
    (before.onOpen === undefined) === (after.onOpen === undefined),
);

/** Accepts `8h30`, `0830` and `8:30`, as people write times. */
export function parseClock(typed: string): string {
  const match = /^(\d{1,2})\s*[:hH.]?\s*(\d{2})?$/.exec(typed.trim());
  if (!match) return typed;
  return `${(match[1] ?? '').padStart(2, '0')}:${match[2] ?? '00'}`;
}

function DayDialog({
  row,
  day,
  onClose,
}: {
  row: Api.AttendanceRow;
  day: Day;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const calendar = useCalendar();
  const [kind, setKind] = useState<'PRESENT' | 'ABSENT'>(
    kindOf(day) === 'absent' ? 'ABSENT' : 'PRESENT',
  );
  const [checkIn, setCheckIn] = useState(day.checkIn ?? '08:00');
  const [checkOut, setCheckOut] = useState(day.checkOut ?? '');
  const [reason, setReason] = useState(day.absenceReason ?? '');
  const [hours, setHours] = useState('');
  const [tried, setTried] = useState(false);
  const correct = useAction(api.attendance.correct, {
    refresh: [api.attendance.month],
    onDone: onClose,
  });
  const params = { employeeId: row.employeeId, date: day.date };
  const clock = (typed: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(parseClock(typed));
  const wire = parseDecimalInput(hours);
  const facts: [string, string][] = [
    ['attendance.worked', day.workedHours],
    ['attendance.overtime50', day.overtime50],
    ['attendance.overtime75', day.overtime75],
    ['attendance.overtime100', day.overtime100],
    ['attendance.absenceLong', day.absenceHours],
  ];
  const seen = facts.filter(([, value]) => !isZero(value));
  return (
    <Dialog
      title={
        <>
          <bdi>{name(row.name, row.nameAr)}</bdi>
          <span className="mt-0.5 block text-[15px] font-normal text-ink2 first-letter:uppercase">
            {calendar.day(day.date)}
          </span>
        </>
      }
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (kind === 'PRESENT') {
          if (!clock(checkIn) || !clock(checkOut)) return;
          correct.mutate({
            params,
            body: { kind, checkIn: parseClock(checkIn), checkOut: parseClock(checkOut) },
          });
        } else {
          if (reason.trim().length < 2 || (hours.trim() !== '' && wire === null)) return;
          correct.mutate({
            params,
            body: { kind, reason: reason.trim(), ...(wire ? { hours: wire } : {}) },
          });
        }
      }}
      footer={
        <>
          {day.recorded && (
            <Button
              variant="quiet"
              className="me-auto"
              onClick={() => {
                correct.mutate({ params, body: { kind: 'CLEAR' } });
              }}
            >
              {t('day.clear')}
            </Button>
          )}
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={correct.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {correct.error && <ErrorNotice error={correct.error} />}
      {day.anomaly && (
        <Notice tone="warn">
          {t('day.missingPunch', { time: day.checkIn ?? day.checkOut ?? '' })}
        </Notice>
      )}
      {day.nature !== 'WORK' && (
        <p className="text-ink2">
          {day.leaveKind
            ? t(`leaveKind.${day.leaveKind}`)
            : t(day.nature === 'HOLIDAY' ? 'legend.holiday' : 'legend.rest')}
        </p>
      )}
      {seen.length > 0 && (
        <dl className="flex flex-wrap gap-x-7 gap-y-1">
          {seen.map(([key, value]) => (
            <div key={key}>
              <dt className="text-label text-ink2">
                {t(key as 'attendance.worked' | 'attendance.overtime50')}
              </dt>
              <dd className="text-[17px] font-semibold">
                <Quantity value={value} /> {t('unit.h')}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <Segmented
        label={t('day.what')}
        value={kind}
        options={[
          { value: 'PRESENT', label: t('day.present') },
          { value: 'ABSENT', label: t('day.absent') },
        ]}
        onChange={setKind}
      />
      {kind === 'PRESENT' ? (
        <div className="grid grid-cols-2 items-start gap-4">
          <TextField
            label={t('day.in')}
            code
            autoFocus
            value={checkIn}
            placeholder="08:00"
            error={tried && !clock(checkIn) ? t('field.invalid') : undefined}
            onChange={(event) => {
              setCheckIn(event.target.value);
            }}
          />
          <TextField
            label={t('day.out')}
            code
            value={checkOut}
            placeholder="16:30"
            error={tried && !clock(checkOut) ? t('field.invalid') : undefined}
            onChange={(event) => {
              setCheckOut(event.target.value);
            }}
          />
        </div>
      ) : (
        <div className="grid grid-cols-[1fr_130px] items-start gap-4">
          <TextField
            label={t('day.reason')}
            value={reason}
            error={tried && reason.trim().length < 2 ? t('field.required') : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
          <AmountField
            label={t('day.hours')}
            optional
            value={hours}
            hint={t('day.wholeDay')}
            error={tried && hours.trim() !== '' && wire === null ? t('field.invalid') : undefined}
            onChange={setHours}
          />
        </div>
      )}
      <p className="text-label text-ink2">{t('day.hint')}</p>
    </Dialog>
  );
}
