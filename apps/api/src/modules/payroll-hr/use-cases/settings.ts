import type { api, BodyOf } from '@zaki/contracts';
import { recordAudit } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { found, fromDb, toDb } from '../convert.js';
import type { OvertimeTier, TimeRules } from '../domain/time.js';
import type { Deps, Scope, TenantTx } from '../ports.js';

const employer = (tx: TenantTx, { tenantId, dossierId }: Scope) =>
  tx.dossier.findFirst({
    where: { tenantId, id: dossierId },
    select: { cnasEmployerNumber: true, cacobatphNumber: true },
  });

/** What applies until the settings are saved for the first time. */
const DEFAULTS = {
  restDays: [5, 6],
  breakMinutes: 60,
  lateToleranceMinutes: 10,
  overtimeWeekday: 50,
  overtimeNight: 75,
  overtimeRestDay: 100,
  holidays: [] as Date[],
  cnasPaymentCentre: null,
  attendanceLayout: null,
  version: 0,
};

export const settingsRow = async (tx: TenantTx, { tenantId, dossierId }: Scope) =>
  (await tx.payrollSettings.findFirst({ where: { tenantId, dossierId } })) ?? DEFAULTS;

export async function timeRules(tx: TenantTx, scope: Scope): Promise<TimeRules> {
  const row = await settingsRow(tx, scope);
  return {
    restDays: row.restDays,
    breakMinutes: row.breakMinutes,
    lateToleranceMinutes: row.lateToleranceMinutes,
    // The database only accepts these three.
    overtimeWeekday: row.overtimeWeekday as OvertimeTier,
    overtimeNight: row.overtimeNight as OvertimeTier,
    overtimeRestDay: row.overtimeRestDay as OvertimeTier,
    holidays: new Set(row.holidays.map(fromDb)),
  };
}

export async function readSettings(tx: TenantTx, scope: Scope): Promise<api.PayrollSettings> {
  const row = await settingsRow(tx, scope);
  const company = found(await employer(tx, scope));
  return {
    restDays: row.restDays,
    breakMinutes: row.breakMinutes,
    lateToleranceMinutes: row.lateToleranceMinutes,
    overtimeWeekday: row.overtimeWeekday as OvertimeTier,
    overtimeNight: row.overtimeNight as OvertimeTier,
    overtimeRestDay: row.overtimeRestDay as OvertimeTier,
    holidays: row.holidays.map(fromDb),
    cnasPaymentCentre: row.cnasPaymentCentre,
    ...company,
    version: row.version,
  };
}

export const updateSettings = (
  { db }: Deps,
  ctx: TenantContext,
  { version, holidays, cnasPaymentCentre, ...body }: BodyOf<typeof api.payrollSetup.update>,
): Promise<api.PayrollSettings> => {
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  return db.withTenant(ctx, async (tx) => {
    const data = {
      ...body,
      restDays: [...new Set(body.restDays)].sort(),
      holidays: [...new Set(holidays)].sort().map(toDb),
      ...(cnasPaymentCentre === undefined ? {} : { cnasPaymentCentre }),
    };
    if (version === 0) {
      const { count } = await tx.payrollSettings.createMany({
        data: [{ tenantId, dossierId, ...data }],
        skipDuplicates: true,
      });
      if (count === 0) throw new AppError('resource.version_conflict');
    } else {
      const { count } = await tx.payrollSettings.updateMany({
        where: { tenantId, dossierId, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw new AppError('resource.version_conflict');
    }
    const after = await readSettings(tx, scope);
    await recordAudit(tx, ctx, {
      action: 'payroll.settings.updated',
      entityType: 'payroll_settings',
      entityId: dossierId,
      after: { ...after },
    });
    return after;
  });
};

/** Kept for the next file, without touching the version a form may be editing. */
export const rememberLayout = (
  tx: TenantTx,
  { tenantId, dossierId }: Scope,
  layout: api.AttendanceLayout,
) =>
  tx.payrollSettings.upsert({
    where: { tenantId_dossierId: { tenantId, dossierId } },
    create: { tenantId, dossierId, attendanceLayout: layout },
    update: { attendanceLayout: layout },
  });
