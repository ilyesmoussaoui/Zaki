import type { Decimal } from '@zaki/fiscal-engine';
import { exact, fromDb, fromDbOrNull, toDb } from '../convert.js';
import { firstDay, lastDay, type IsoDate, type Period } from '../domain/calendar.js';
import {
  dailyHoursOf,
  type DayRecord,
  type Employment,
  type Leave,
  type TimeRules,
} from '../domain/time.js';
import type { Scope, TenantTx } from '../ports.js';
import { contractOn } from './employees.js';
import { grantedLeaves } from './leaves.js';

type Row = NonNullable<Awaited<ReturnType<TenantTx['employee']['findFirst']>>>;
type Contract = NonNullable<Awaited<ReturnType<TenantTx['employmentContract']['findFirst']>>>;

export interface StaffMember {
  readonly row: Row;
  readonly employment: Employment;
  /** The contract that pays the month: the last one that began before its end. */
  readonly contract: Contract | null;
  readonly contracts: readonly Contract[];
  readonly dailyHours: Decimal | null;
  readonly leaves: readonly Leave[];
}

/** Everyone employed for at least one day of the month, by name. */
export async function staffOf(
  tx: TenantTx,
  scope: Scope,
  month: Period,
  rules: TimeRules,
): Promise<StaffMember[]> {
  const { tenantId, dossierId } = scope;
  const [from, to] = [firstDay(month), lastDay(month)];
  const rows = await tx.employee.findMany({
    where: {
      tenantId,
      dossierId,
      hiredOn: { lte: toDb(to) },
      OR: [{ leftOn: null }, { leftOn: { gte: toDb(from) } }],
    },
    include: { employmentContracts: true },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
  });
  const leaves = await grantedLeaves(tx, scope, from, to);
  return rows.map(({ employmentContracts: contracts, ...row }) => {
    const leftOn = fromDbOrNull(row.leftOn);
    const contract = contractOn(contracts, leftOn && leftOn < to ? leftOn : to);
    return {
      row,
      employment: { from: fromDb(row.hiredOn), to: leftOn },
      contract,
      contracts,
      dailyHours: contract && dailyHoursOf(exact(contract.monthlyHours), rules.restDays),
      leaves: leaves.get(row.id) ?? [],
    };
  });
}

export type AttendanceRow = NonNullable<
  Awaited<ReturnType<TenantTx['attendanceRecord']['findFirst']>>
>;
export async function attendanceOf(
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  from: IsoDate,
  to: IsoDate,
): Promise<Map<string, AttendanceRow[]>> {
  const rows = await tx.attendanceRecord.findMany({
    where: { tenantId, dossierId, workDate: { gte: toDb(from), lte: toDb(to) } },
    orderBy: { workDate: 'asc' },
  });
  const byEmployee = new Map<string, AttendanceRow[]>();
  for (const row of rows) {
    const mine = byEmployee.get(row.employeeId);
    if (mine) mine.push(row);
    else byEmployee.set(row.employeeId, [row]);
  }
  return byEmployee;
}
export const dayRecord = (row: AttendanceRow): DayRecord => ({
  date: fromDb(row.workDate),
  missingPunch: row.anomaly === 'MISSING_PUNCH',
  workedHours: exact(row.workedHours),
  overtime50: exact(row.overtime50),
  overtime75: exact(row.overtime75),
  overtime100: exact(row.overtime100),
  absenceHours: exact(row.absenceHours),
});
