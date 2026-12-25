import type { api, BodyOf } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit } from '../../../platform/database/index.js';
import { inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { amount, amountOrNull, found, invalid, sent, toDb, updated } from '../convert.js';
import { DEFAULT_RUBRIQUES } from '../domain/default-rubriques.js';
import { evaluate, FormulaError, parseFormula } from '../domain/formula.js';
import { EXAMPLE, VARIABLE_NAMES, VARIABLES } from '../domain/variables.js';
import type { Deps, Scope, TenantTx } from '../ports.js';

type Rubrique = api.Rubrique;
type Input = BodyOf<typeof api.rubriques.create>;
type Changes = { readonly [K in keyof Input]?: Input[K] | undefined };
type Row = NonNullable<Awaited<ReturnType<TenantTx['payItem']['findFirst']>>>;

const present = (row: Row, assigned: number): Rubrique => ({
  id: row.id,
  code: row.code,
  labelFr: row.labelFr,
  labelAr: row.labelAr,
  kind: row.kind,
  method: row.method,
  value: amountOrNull(row.defaultValue),
  rate: amountOrNull(row.defaultRate),
  formula: row.formula,
  isContributory: row.isContributory,
  irgRule: row.irgRule,
  appliesToAll: row.appliesToAll,
  glAccountCode: row.glAccountCode,
  position: row.position,
  assigned,
  archivedAt: row.archivedAt?.toISOString() ?? null,
  version: row.version,
});

const assignedNow = async (tx: TenantTx, { tenantId, dossierId }: Scope, today: string) => {
  const counts = await tx.employeePayItem.groupBy({
    by: ['payItemId'],
    where: {
      tenantId,
      dossierId,
      validFrom: { lte: toDb(today) },
      OR: [{ validTo: null }, { validTo: { gte: toDb(today) } }],
    },
    _count: { _all: true },
  });
  return new Map(counts.map((c) => [c.payItemId, c._count._all]));
};

const read = async (tx: TenantTx, scope: Scope, id: string, today: string): Promise<Rubrique> => {
  const { tenantId, dossierId } = scope;
  const row = found(await tx.payItem.findFirst({ where: { tenantId, dossierId, id } }));
  return present(row, (await assignedNow(tx, scope, today)).get(id) ?? 0);
};

/** Refuses what a payroll run could not compute later. */
function check(input: Omit<Input, 'code' | 'labelFr' | 'position' | 'appliesToAll'>): void {
  if (input.kind !== 'EARNING') {
    // A deduction taken after tax cannot change the bases.
    if (input.isContributory) throw invalid('isContributory', 'earning_only');
    if (input.irgRule !== 'NONE') throw invalid('irgRule', 'earning_only');
  }
  if (input.method === 'FORMULA' && !input.formula) throw invalid('formula', 'required');
  if (input.formula) {
    try {
      parseFormula(input.formula, VARIABLE_NAMES);
    } catch (error) {
      if (error instanceof FormulaError) throw invalid('formula', error.code);
      throw error;
    }
  }
}

const columns = ({ value, rate, isContributory, irgRule, ...input }: Changes) =>
  sent({
    ...input,
    defaultValue: value,
    defaultRate: rate,
    isContributory,
    irgRule,
    isTaxable: irgRule === undefined ? undefined : irgRule !== 'NONE',
  });

export const listRubriques = ({ db }: Deps, ctx: TenantContext) => {
  const scope = inDossier(ctx);
  return db.withTenant(ctx, async (tx) => {
    const rows = await tx.payItem.findMany({
      where: { tenantId: scope.tenantId, dossierId: scope.dossierId },
      orderBy: [{ position: 'asc' }, { code: 'asc' }],
    });
    const assigned = await assignedNow(tx, scope, ctx.fiscalDate);
    return {
      items: rows.map((row) => present(row, assigned.get(row.id) ?? 0)),
      variables: Object.entries(VARIABLES).map(([name, { fr, ar, example }]) => ({
        name,
        fr,
        ar,
        example,
      })),
    };
  });
};

export async function createRubrique(
  tx: TenantTx,
  ctx: TenantContext,
  input: Input,
): Promise<Rubrique> {
  check(input);
  const scope = inDossier(ctx);
  const { tenantId, dossierId } = scope;
  const { id } = await tx.payItem.create({
    data: { ...columns(input), tenantId, dossierId } as Parameters<
      TenantTx['payItem']['create']
    >[0]['data'],
  });
  await recordAudit(tx, ctx, {
    action: 'payroll.rubrique.created',
    entityType: 'pay_item',
    entityId: id,
    after: { ...input },
  });
  return read(tx, scope, id, ctx.fiscalDate);
}

export const updateRubrique = (
  { db }: Deps,
  ctx: TenantContext,
  id: string,
  { version, archived, ...changes }: BodyOf<typeof api.rubriques.update>,
): Promise<Rubrique> => {
  const scope = inDossier(ctx);
  return db.withTenant(ctx, async (tx) => {
    const before = await read(tx, scope, id, ctx.fiscalDate);
    check({ ...before, ...sent(changes) } as Input);
    updated(
      await tx.payItem.updateMany({
        where: { tenantId: scope.tenantId, dossierId: scope.dossierId, id, version },
        data: {
          ...columns(changes),
          ...(archived === undefined ? {} : { archivedAt: archived ? ctx.now : null }),
          version: { increment: 1 },
        },
      }),
    );
    const after = await read(tx, scope, id, ctx.fiscalDate);
    await recordAudit(tx, ctx, {
      action: 'payroll.rubrique.updated',
      entityType: 'pay_item',
      entityId: id,
      before: { ...before },
      after: { ...after },
    });
    return after;
  });
};

export async function installDefaults(tx: TenantTx, ctx: TenantContext) {
  const { tenantId, dossierId } = inDossier(ctx);
  const { count } = await tx.payItem.createMany({
    data: DEFAULT_RUBRIQUES.map(({ value, rate, appliesToAll = false, ...template }, index) => ({
      ...template,
      tenantId,
      dossierId,
      appliesToAll,
      defaultValue: value ?? null,
      defaultRate: rate ?? null,
      isTaxable: template.irgRule !== 'NONE',
      position: (index + 1) * 10,
    })),
    skipDuplicates: true,
  });
  if (count > 0) {
    await recordAudit(tx, ctx, {
      action: 'payroll.rubrique.defaults_installed',
      entityType: 'pay_item',
      after: { created: count },
    });
  }
  return { created: count };
}

/**
 * Without a single rubrique, not even the base salary is paid: every payslip would say zero.
 * A company that never opened that page gets the usual ones.
 */
export async function ensureRubriques(tx: TenantTx, ctx: TenantContext): Promise<void> {
  const { tenantId, dossierId } = inDossier(ctx);
  const some = await tx.payItem.findFirst({ where: { tenantId, dossierId }, select: { id: true } });
  if (!some) await installDefaults(tx, ctx);
}

export function tryFormula(formula: string): z.input<typeof api.rubriques.tryFormula.response> {
  try {
    const result = evaluate(parseFormula(formula, VARIABLE_NAMES), EXAMPLE);
    return { result: amount(result), error: null };
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    const { code, position, word } = error;
    return { result: null, error: { code, position, word: word ?? null } };
  }
}
