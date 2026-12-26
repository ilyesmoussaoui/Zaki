import { isOpen, type api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { yearStartOn } from '../domain/calendar.js';
import { DEFAULT_RULES } from '../domain/rules.js';
import type { ScfDeps } from '../ports.js';
import * as repo from '../repository.js';
import * as present from './present.js';

export const AUTO_POSTING = { module: 'scf_accounting', flag: 'enable_auto_scf_posting' } as const;

export function getSetup(
  deps: ScfDeps,
  ctx: TenantContext,
): Promise<z.input<typeof api.accountingSetup.get.response>> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const company = repo.found(
      await tx.dossier.findFirst({
        where: { id: c.dossierId },
        select: { fiscalYearStartMonth: true },
      }),
    );
    const journals = await repo.findJournals(tx, c);
    return {
      ready: await repo.isReady(tx, c),
      suggestedYearStart: yearStartOn(ctx.fiscalDate, company.fiscalYearStartMonth),
      autoPosting: isOpen(AUTO_POSTING, ctx.entitlements),
      journals: journals.map(({ id, code, nameFr, nameAr, kind }) => ({
        id,
        code,
        nameFr,
        nameAr,
        kind,
      })),
    };
  });
}

export async function openBooks(
  body: z.output<typeof api.accountingSetup.open.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const c = inDossier(ctx);
  if (!body.yearStartsOn.endsWith('-01')) {
    throw new AppError('request.invalid', {
      fields: [{ path: 'yearStartsOn', code: 'monthStart' }],
    });
  }
  await repo.lockCompany(tx, c);
  if (await repo.isReady(tx, c)) throw new AppError('resource.already_exists');
  const accounts = await repo.seed(tx, c);
  const yearId = await repo.openYear(tx, c, body.yearStartsOn);
  await recordAudit(tx, ctx, {
    action: 'accounting.books.opened',
    entityType: 'FiscalYear',
    entityId: yearId,
    after: { yearStartsOn: body.yearStartsOn },
  });
  return { yearId, accounts };
}

export function listAccounts(deps: ScfDeps, ctx: TenantContext) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const used = await repo.usedAccounts(tx, c);
    const rows = await repo.findAccounts(tx, c);
    return { items: rows.map((row) => present.account(row, used)) };
  });
}

export async function createAccount(
  body: z.output<typeof api.glAccounts.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const row = await repo.createAccount(tx, inDossier(ctx), {
    code: body.code,
    nameFr: body.nameFr,
    nameAr: body.nameAr ?? null,
    isReconcilable: body.isReconcilable,
  });
  await recordAudit(tx, ctx, {
    action: 'accounting.account.created',
    entityType: 'GlAccount',
    entityId: row.id,
    after: { code: row.code, nameFr: row.nameFr },
  });
  return present.account(row, new Set());
}

export function updateAccount(
  deps: ScfDeps,
  id: string,
  { version, archived, ...changes }: z.output<typeof api.glAccounts.update.body>,
  ctx: TenantContext,
) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const before = await repo.findAccount(tx, c, id);
    const used = await repo.usedAccounts(tx, c);
    if (archived && used.has(id)) {
      const keeps = await repo.accountIsNeeded(tx, c, id);
      if (keeps) throw new AppError('accounting.account_in_use');
    }
    repo.changed(
      await tx.glAccount.updateMany({
        where: { id, dossierId: c.dossierId, version },
        data: {
          ...changes,
          ...(archived === undefined ? {} : { archivedAt: archived ? ctx.now : null }),
          version: { increment: 1 },
        } as Parameters<typeof tx.glAccount.updateMany>[0]['data'],
      }),
    );
    const after = await repo.findAccount(tx, c, id);
    await recordAudit(tx, ctx, {
      action: 'accounting.account.updated',
      entityType: 'GlAccount',
      entityId: id,
      before: {
        nameFr: before.nameFr,
        nameAr: before.nameAr,
        archived: before.archivedAt !== null,
      },
      after: { nameFr: after.nameFr, nameAr: after.nameAr, archived: after.archivedAt !== null },
    });
    return present.account(after, used);
  });
}

export function listRules(deps: ScfDeps, ctx: TenantContext) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const rules = await repo.findRules(tx, c);
    // They need a row to be changed on this page. Support only reads.
    if (rules.length < DEFAULT_RULES.length && !ctx.identity.impersonation) {
      if (await repo.isReady(tx, c)) await repo.addMissingRules(tx, c);
      return { items: (await repo.findRules(tx, c)).map(present.rule) };
    }
    return { items: rules.map(present.rule) };
  });
}

export function updateRule(
  deps: ScfDeps,
  id: string,
  { version, debitAccountId, creditAccountId }: z.output<typeof api.postingRules.update.body>,
  ctx: TenantContext,
) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const before = await repo.findRule(tx, c, id);
    for (const accountId of [debitAccountId, creditAccountId]) {
      if (!accountId) continue;
      const { code, isPostable, archivedAt } = await repo.findAccount(tx, c, accountId);
      if (!isPostable || archivedAt) {
        throw new AppError('accounting.account_not_usable', { params: { code } });
      }
    }
    repo.changed(
      await tx.postingRule.updateMany({
        where: { id, dossierId: c.dossierId, version },
        data: {
          ...(debitAccountId ? { debitAccountId } : {}),
          ...(creditAccountId ? { creditAccountId } : {}),
          version: { increment: 1 },
        },
      }),
    );
    const after = await repo.findRule(tx, c, id);
    const codes = (r: typeof after) => ({
      debit: r.debitAccount.code,
      credit: r.creditAccount.code,
    });
    await recordAudit(tx, ctx, {
      action: 'accounting.rule.updated',
      entityType: 'PostingRule',
      entityId: id,
      before: codes(before),
      after: codes(after),
    });
    return present.rule(after);
  });
}
