import type { api, BodyOf } from '@zaki/contracts';
import { D, Decimal, sum, toAmount, ZERO } from '@zaki/fiscal-engine';
import { recordAudit } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { amount, found, fromDb, fullName, fullNameAr, invalid, toDb } from '../convert.js';
import {
  guessLayout,
  readAttendance,
  sampleOf,
  type AttendanceFile,
  type ClockedEmployee,
  type Layout,
} from '../domain/attendance-file.js';
import {
  addDays,
  algiersClock,
  algiersInstant,
  datesOf,
  firstDay,
  lastDay,
  monthOf,
  periodOf,
  yearOf,
  type IsoDate,
  type Period,
} from '../domain/calendar.js';
import {
  countDay,
  countMonth,
  intervalsOf,
  natureOf,
  type DayCount,
  type TimeRules,
} from '../domain/time.js';
import type { Deps, Scope, TenantTx } from '../ports.js';
import { rememberLayout, settingsRow, timeRules } from './settings.js';
import { attendanceOf, dayRecord, staffOf, type AttendanceRow, type StaffMember } from './staff.js';

type Day = api.AttendanceDay;

const amounts = (count: DayCount) => ({
  workedHours: toAmount(count.workedHours),
  overtime50: toAmount(count.overtime50),
  overtime75: toAmount(count.overtime75),
  overtime100: toAmount(count.overtime100),
  absenceHours: toAmount(count.absenceHours),
});
const NO_HOURS: DayCount = {
  workedHours: ZERO,
  overtime50: ZERO,
  overtime75: ZERO,
  overtime100: ZERO,
  absenceHours: ZERO,
};

function presentDay(
  date: IsoDate,
  member: StaffMember,
  rules: TimeRules,
  row: AttendanceRow | undefined,
): Day {
  const { nature, leave } = natureOf(date, rules, member.employment, member.leaves);
  return {
    date,
    nature,
    leaveKind: leave,
    checkIn: row?.checkIn ? algiersClock(row.checkIn) : null,
    checkOut: row?.checkOut ? algiersClock(row.checkOut) : null,
    ...(row
      ? {
          workedHours: amount(row.workedHours),
          overtime50: amount(row.overtime50),
          overtime75: amount(row.overtime75),
          overtime100: amount(row.overtime100),
          absenceHours: amount(row.absenceHours),
        }
      : amounts(NO_HOURS)),
    absenceReason: row?.absenceReason ?? null,
    anomaly: row?.anomaly === 'MISSING_PUNCH' ? 'MISSING_PUNCH' : null,
    corrected: row !== undefined && row.correctedById !== null,
    recorded: row !== undefined,
  };
}

const importedBy = { importedBy: { select: { fullName: true } }, file: true } as const;
type ImportRow = NonNullable<Awaited<ReturnType<TenantTx['attendanceImport']['findFirst']>>> & {
  readonly importedBy: { fullName: string } | null;
  readonly file: { originalName: string };
};
const presentImport = (row: ImportRow) => ({
  id: row.id,
  fileName: row.file.originalName,
  from: fromDb(row.periodStart),
  to: fromDb(row.periodEnd),
  rows: row.rowsTotal,
  rejected: row.rowsRejected,
  importedBy: row.importedBy?.fullName ?? null,
  importedAt: row.createdAt.toISOString(),
});

export const readMonth = ({ db }: Deps, ctx: TenantContext, month: Period) => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  const [from, to] = [firstDay(month), lastDay(month)];
  return db.withTenant(ctx, async (tx) => {
    const rules = await timeRules(tx, scope);
    const staff = await staffOf(tx, scope, month, rules);
    const records = await attendanceOf(tx, scope, from, to);
    const imports = await tx.attendanceImport.findMany({
      where: {
        tenantId,
        dossierId,
        periodStart: { lte: toDb(to) },
        periodEnd: { gte: toDb(from) },
      },
      include: importedBy,
      orderBy: { createdAt: 'desc' },
    });
    const validated = await tx.payrollRun.count({
      where: {
        tenantId,
        dossierId,
        periodYear: yearOf(month),
        periodMonth: monthOf(month),
        status: 'VALIDATED',
      },
    });
    return {
      month,
      rows: staff.map((member) => {
        const mine = records.get(member.row.id) ?? [];
        const byDate = new Map(mine.map((row) => [fromDb(row.workDate), row]));
        const total = countMonth(
          month,
          member.employment,
          member.dailyHours ?? ZERO,
          rules,
          member.leaves,
          mine.map(dayRecord),
        );
        return {
          employeeId: member.row.id,
          code: member.row.code,
          name: fullName(member.row),
          nameAr: fullNameAr(member.row),
          jobTitle: member.row.jobTitle,
          days: datesOf(month).map((d) => presentDay(d, member, rules, byDate.get(d))),
          totals: {
            workedDays: toAmount(total.attendedDays),
            workedHours: toAmount(total.workedHours),
            overtime: toAmount(sum([total.overtime50, total.overtime75, total.overtime100])),
            absenceHours: toAmount(total.absenceHours),
            leaveDays: toAmount(total.leaveDays),
            anomalies: total.missingPunches,
          },
        };
      }),
      imports: imports.map(presentImport),
      payrollValidated: validated > 0,
    };
  });
};

export const correctDay = (
  { db }: Deps,
  ctx: TenantContext,
  employeeId: string,
  date: IsoDate,
  body: BodyOf<typeof api.attendance.correct>,
): Promise<Day> => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  if (date > ctx.fiscalDate) throw invalid('date', 'in_future');
  return db.withTenant(ctx, async (tx) => {
    const rules = await timeRules(tx, scope);
    const staff = await staffOf(tx, scope, periodOf(date), rules);
    const member = found(staff.find((s) => s.row.id === employeeId));
    const { nature } = natureOf(date, rules, member.employment, member.leaves);
    if (nature === 'NOT_EMPLOYED') throw invalid('date', 'not_employed');
    const daily = member.dailyHours ?? ZERO;
    const where = { tenantId, employeeId, workDate: toDb(date) };
    const before = await tx.attendanceRecord.findFirst({ where });

    if (body.kind === 'CLEAR') await tx.attendanceRecord.deleteMany({ where });
    else {
      let count: DayCount;
      let passages: { checkIn: Date | null; checkOut: Date | null };
      if (body.kind === 'PRESENT') {
        count = countDay(intervalsOf([body.checkIn, body.checkOut]), daily, nature, rules);
        passages = {
          checkIn: algiersInstant(date, body.checkIn),
          checkOut: algiersInstant(
            body.checkOut <= body.checkIn ? addDays(date, 1) : date,
            body.checkOut,
          ),
        };
      } else {
        if (nature !== 'WORK') throw invalid('kind', 'not_a_working_day');
        const absent = body.hours === undefined ? daily : D(body.hours);
        if (absent.isZero() || absent.gt(daily)) throw invalid('hours', 'more_than_a_day');
        count = {
          ...NO_HOURS,
          workedHours: Decimal.max(ZERO, daily.minus(absent)),
          absenceHours: absent,
        };
        passages = { checkIn: null, checkOut: null };
      }
      const data = {
        ...amounts(count),
        ...passages,
        absenceReason: body.kind === 'ABSENT' ? body.reason : null,
        anomaly: null,
        correctedById: ctx.identity.userId,
      };
      await tx.attendanceRecord.upsert({
        where: { tenantId_employeeId_workDate: where },
        create: { ...where, dossierId, ...data },
        update: data,
      });
    }
    await recordAudit(tx, ctx, {
      action: 'payroll.attendance.corrected',
      entityType: 'employee',
      entityId: employeeId,
      before: { date, worked: before?.workedHours.toFixed(4) ?? null },
      after: { ...body, date },
    });
    const row = await tx.attendanceRecord.findFirst({ where });
    return presentDay(date, member, rules, row ?? undefined);
  });
};

// Import -------------------------------------------------------------------------------

type ImportBody = BodyOf<typeof api.attendance.preview>;
/** Enough to understand what is wrong. The number of rejected lines is always exact. */
const SHOWN_REJECTIONS = 200;

async function clockedEmployees(
  tx: TenantTx,
  scope: Scope,
  month: Period,
  rules: TimeRules,
): Promise<{ clocked: ClockedEmployee[]; staff: StaffMember[] }> {
  const staff = await staffOf(tx, scope, month, rules);
  const records = await attendanceOf(tx, scope, firstDay(month), lastDay(month));
  const clocked = staff.flatMap((s) => {
    const { biometricId: badge } = s.row;
    if (!badge || !s.dailyHours) return [];
    const corrected = (records.get(s.row.id) ?? []).filter((r) => r.correctedById !== null);
    return [
      {
        id: s.row.id,
        badge,
        employment: s.employment,
        dailyHours: s.dailyHours,
        leaves: s.leaves,
        correctedDays: new Set(corrected.map((r) => fromDb(r.workDate))),
      },
    ];
  });
  return { clocked, staff };
}

export const previewAttendance = (
  { db }: Deps,
  ctx: TenantContext,
  { content, month, layout: chosen }: ImportBody,
): Promise<api.AttendancePreview> => {
  const scope = inDossier(ctx);
  return db.withTenant(ctx, async (tx) => {
    const rules = await timeRules(tx, scope);
    const { clocked, staff } = await clockedEmployees(tx, scope, month, rules);
    const read = (layout: Layout) => ({
      layout,
      file: readAttendance(content, layout, month, clocked, rules),
    });
    let best: { layout: Layout; file: AttendanceFile };
    if (chosen) best = read(chosen);
    else {
      const guessed = read(guessLayout(content, new Set(clocked.map((c) => c.badge))));
      const last = (await settingsRow(tx, scope)).attendanceLayout as Layout | null;
      const previous = last && read(last);
      // The layout of the last file wins as soon as it reads this one as well.
      best = previous && previous.file.days.length >= guessed.file.days.length ? previous : guessed;
    }
    const { layout, file } = best;
    const names = new Map(staff.map((s) => [s.row.id, fullName(s.row)]));
    return {
      layout,
      sample: sampleOf(content, layout.delimiter),
      period: file.period,
      rows: file.rows,
      days: file.days.length,
      employees: file.present.length,
      missingPunches: file.days.filter((d) => d.missingPunch).length,
      rejections: file.rejections.slice(0, SHOWN_REJECTIONS),
      rejected: file.rejections.length,
      silent: file.silent.map((id) => ({ employeeId: id, name: names.get(id) ?? '' })),
    };
  });
};

export async function importAttendance(
  { db, files }: Deps,
  ctx: TenantContext,
  { fileName, content, month, layout }: BodyOf<typeof api.attendance.import>,
) {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  // The original is kept: it is the proof behind the hours that were paid.
  const staged = await files.stage({
    tenantId,
    now: ctx.now,
    name: fileName,
    mimeType: 'text/csv',
    bytes: Buffer.from(content, 'utf8'),
  });
  return db.withTenant(ctx, async (tx) => {
    const rules = await timeRules(tx, scope);
    const { clocked } = await clockedEmployees(tx, scope, month, rules);
    const file = readAttendance(content, layout, month, clocked, rules);
    if (!file.period) throw new AppError('payroll.attendance_file_empty');
    const { from, to } = file.period;
    const row = await tx.attendanceImport.create({
      data: {
        tenantId,
        dossierId,
        fileId: await files.register(tx, staged, ctx.identity.userId),
        periodStart: toDb(from),
        periodEnd: toDb(to),
        rowsTotal: file.rows,
        rowsRejected: file.rejections.length,
        rejections: file.rejections.slice(0, SHOWN_REJECTIONS).map((r) => ({ ...r })),
        importedById: ctx.identity.userId,
        createdAt: ctx.now,
      },
      include: importedBy,
    });
    await tx.attendanceRecord.deleteMany({
      where: {
        tenantId,
        dossierId,
        employeeId: { in: [...file.present] },
        workDate: { gte: toDb(from), lte: toDb(to) },
        correctedById: null,
      },
    });
    await tx.attendanceRecord.createMany({
      data: file.days.map((d) => ({
        tenantId,
        dossierId,
        importId: row.id,
        employeeId: d.employeeId,
        workDate: toDb(d.date),
        checkIn: d.checkIn && algiersInstant(d.date, d.checkIn),
        checkOut:
          d.checkOut && algiersInstant(d.endsNextDay ? addDays(d.date, 1) : d.date, d.checkOut),
        anomaly: d.missingPunch ? 'MISSING_PUNCH' : null,
        ...amounts(d),
      })),
    });
    await rememberLayout(tx, scope, layout);
    await recordAudit(tx, ctx, {
      action: 'payroll.attendance.imported',
      entityType: 'attendance_import',
      entityId: row.id,
      after: { fileName, from, to, rows: file.rows, rejected: file.rejections.length },
    });
    return {
      ...presentImport(row),
      days: file.days.length,
      missingPunches: file.days.filter((d) => d.missingPunch).length,
    };
  });
}
