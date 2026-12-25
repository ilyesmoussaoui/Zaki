import type { api, BodyOf } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  amount,
  found,
  fromDb,
  fromDbOrNull,
  fullName,
  invalid,
  toDb,
  updated,
} from '../convert.js';
import { calendarDays } from '../domain/leave.js';
import type { Leave } from '../domain/time.js';
import type { Deps, Scope, TenantTx } from '../ports.js';

const withName = { employee: { select: { lastName: true, firstName: true } } } as const;
type Row = NonNullable<Awaited<ReturnType<TenantTx['leaveRequest']['findFirst']>>> & {
  readonly employee: { lastName: string; firstName: string };
};
const present = (row: Row): api.LeaveRequest => ({
  id: row.id,
  employeeId: row.employeeId,
  employeeName: fullName(row.employee),
  kind: row.kind,
  status: row.status,
  startsOn: fromDb(row.startsOn),
  endsOn: fromDb(row.endsOn),
  days: amount(row.days),
  note: row.note,
  version: row.version,
});

const cursorKey = z.tuple([z.iso.date(), z.uuid()]);
export const listLeaves = (
  { db }: Deps,
  ctx: TenantContext,
  { cursor, limit, status, employeeId }: z.output<typeof api.leaves.list.query>,
) => {
  const { tenantId, dossierId } = inDossier(ctx);
  return db.withTenant(ctx, async (tx) => {
    const after = cursor ? decodeCursor(cursorKey, cursor) : null;
    const rows = await tx.leaveRequest.findMany({
      where: {
        tenantId,
        dossierId,
        ...(status ? { status } : {}),
        ...(employeeId ? { employeeId } : {}),
        ...(after
          ? {
              OR: [
                { startsOn: { lt: toDb(after[0]) } },
                { startsOn: toDb(after[0]), id: { lt: after[1] } },
              ],
            }
          : {}),
      },
      include: withName,
      orderBy: [{ startsOn: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page.at(-1) : undefined;
    return {
      items: page.map(present),
      nextCursor: last ? encodeCursor([fromDb(last.startsOn), last.id]) : null,
    };
  });
};

async function refuseOverlap(
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  leave: { id?: string; employeeId: string; startsOn: Date; endsOn: Date },
): Promise<void> {
  const others = await tx.leaveRequest.count({
    where: {
      tenantId,
      dossierId,
      employeeId: leave.employeeId,
      status: { in: ['REQUESTED', 'APPROVED'] },
      startsOn: { lte: leave.endsOn },
      endsOn: { gte: leave.startsOn },
      ...(leave.id ? { id: { not: leave.id } } : {}),
    },
  });
  if (others > 0) throw new AppError('payroll.leave_overlap');
}

export async function requestLeave(
  tx: TenantTx,
  ctx: TenantContext,
  { employeeId, kind, startsOn, endsOn, note }: BodyOf<typeof api.leaves.request>,
): Promise<api.LeaveRequest> {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  if (endsOn < startsOn) throw invalid('endsOn', 'before_start');
  // Two requests for one person wait for each other here.
  await tx.$queryRaw`SELECT 1 FROM employees
    WHERE tenant_id = ${tenantId}::uuid AND id = ${employeeId}::uuid FOR UPDATE`;
  const employee = await tx.employee.findFirst({ where: { tenantId, dossierId, id: employeeId } });
  if (!employee) throw invalid('employeeId', 'unknown');
  if (startsOn < fromDb(employee.hiredOn)) throw invalid('startsOn', 'before_hiring');
  const leftOn = fromDbOrNull(employee.leftOn);
  if (leftOn && endsOn > leftOn) throw invalid('endsOn', 'after_leaving');
  const dates = { startsOn: toDb(startsOn), endsOn: toDb(endsOn) };
  const days = calendarDays(startsOn, endsOn);
  if (days > 366) throw invalid('endsOn', 'too_long');
  await refuseOverlap(tx, scope, { employeeId, ...dates });
  const row = await tx.leaveRequest.create({
    data: {
      tenantId,
      dossierId,
      employeeId,
      kind,
      ...dates,
      days: String(days),
      note: note ?? null,
    },
    include: withName,
  });
  await recordAudit(tx, ctx, {
    action: 'payroll.leave.requested',
    entityType: 'leave_request',
    entityId: row.id,
    after: { startsOn, endsOn, days },
  });
  return present(row);
}

/** From which states a decision may be taken. A leave granted by mistake can be cancelled. */
const FROM = {
  APPROVED: ['REQUESTED'],
  REFUSED: ['REQUESTED'],
  CANCELLED: ['REQUESTED', 'APPROVED'],
} as const;

export const decideLeave = (
  { db }: Deps,
  ctx: TenantContext,
  id: string,
  { status, version }: BodyOf<typeof api.leaves.decide>,
): Promise<api.LeaveRequest> => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  return db.withTenant(ctx, async (tx) => {
    const where = { tenantId, dossierId, id };
    const row = found(await tx.leaveRequest.findFirst({ where }));
    if (!FROM[status].some((from) => from === row.status)) {
      throw new AppError('resource.invalid_state');
    }
    updated(
      await tx.leaveRequest.updateMany({
        where: { ...where, version },
        data: {
          status,
          approvedById: status === 'APPROVED' ? ctx.identity.userId : row.approvedById,
          version: { increment: 1 },
        },
      }),
    );
    await recordAudit(tx, ctx, {
      action: `payroll.leave.${status.toLowerCase()}`,
      entityType: 'leave_request',
      entityId: id,
      before: { status: row.status },
      after: { status },
    });
    return present(found(await tx.leaveRequest.findFirst({ where, include: withName })));
  });
};

/** Granted leaves that touch a period, by employee. */
export async function grantedLeaves(
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  from: string,
  to: string,
): Promise<Map<string, Leave[]>> {
  const rows = await tx.leaveRequest.findMany({
    where: {
      tenantId,
      dossierId,
      status: 'APPROVED',
      startsOn: { lte: toDb(to) },
      endsOn: { gte: toDb(from) },
    },
  });
  const byEmployee = new Map<string, Leave[]>();
  for (const row of rows) {
    const leave = { kind: row.kind, from: fromDb(row.startsOn), to: fromDb(row.endsOn) };
    byEmployee.set(row.employeeId, [...(byEmployee.get(row.employeeId) ?? []), leave]);
  }
  return byEmployee;
}
