import type { api } from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { toDbDate } from '../domain/dates.js';
import type { Deps } from '../ports.js';
import { statementOf, type Statement, type Target } from './statement.js';

type FileBody = z.output<typeof api.etat104.file.body>;

/** Named in the audit log. */
const NAMES = {
  CLIENT_ANNUAL_ETAT_104: 'etat104',
  CLIENT_MONTHLY: 'client_statement',
  SUPPLIER_MONTHLY: 'supplier_statement',
} as const;

const newRow = (ctx: TenantContext, s: Statement, revision: number) => {
  const { tenantId, dossierId } = inDossier(ctx);
  return {
    tenantId,
    dossierId,
    kind: s.target.kind,
    year: s.target.year,
    month: s.target.month,
    revision,
    rulesetId: s.ruleset.id,
    preparedById: ctx.identity.userId,
  };
};

/** Records that the customer sent the statement. Its lines are frozen from here on. */
export async function fileStatement(
  deps: Deps,
  ctx: TenantContext,
  tx: TenantTx,
  target: Target,
  body: FileBody,
): Promise<{ status: 'FILED'; filedOn: string }> {
  // Nothing of this is chained. Holding the chain keeps new documents out meanwhile.
  await deps.chain.begin(tx, inDossier(ctx));
  const s = await statementOf(deps, tx, ctx, target);
  if (s.row?.status === 'FILED') throw new AppError('fiscal.period_filed');
  const blocking = s.checks.filter((c) => c.severity === 'BLOCKER').map((c) => c.code);
  if (blocking.length > 0) {
    throw new AppError('fiscal.checks_blocking', { params: { checks: blocking.join(',') } });
  }
  if (body.filedOn > ctx.fiscalDate || body.filedOn <= s.to) {
    throw new AppError('request.invalid', { fields: [{ path: 'filedOn', code: 'out_of_range' }] });
  }
  const { gap, outsideTva, g50Tva } = s.reconciliation;
  if (!D(gap).isZero() && !body.gapExplanation) {
    throw new AppError('fiscal.gap_explanation_required', { params: { gap } });
  }
  const row = s.row ?? (await tx.taxStatement.create({ data: newRow(ctx, s, 0) }));
  const { tenantId, dossierId } = row;
  await tx.taxStatementLine.createMany({
    data: s.rows.map((r) => ({
      tenantId,
      dossierId,
      statementId: row.id,
      lineNo: r.lineNo,
      partnerId: r.partnerId,
      partnerName: r.name,
      nif: r.nif,
      rc: r.rc,
      ai: r.ai,
      address: r.address,
      dgiRegistrationNo: r.dgiRegistrationNo,
      documentNumber: r.documentNumber,
      documentDate: r.documentDate && toDbDate(r.documentDate),
      amountHt: r.ht,
      amountTva: r.tva,
      issues: r.issues.map((issue) => ({ ...issue })),
    })),
  });
  await tx.taxStatement.updateMany({
    where: { id: row.id },
    data: {
      status: 'FILED',
      rulesetId: s.ruleset.id,
      totalHt: s.totalHt,
      totalTva: s.totalTva,
      outsideStatementTva: outsideTva,
      g50TvaTotal: g50Tva,
      reconciliationGap: gap,
      gapExplanation: D(gap).isZero() ? null : (body.gapExplanation ?? null),
      filedOn: toDbDate(body.filedOn),
      filingReference: body.reference,
      updatedAt: ctx.now,
      version: { increment: 1 },
    },
  });
  await recordAudit(tx, ctx, {
    action: `fiscal.${NAMES[target.kind]}.filed`,
    entityType: 'tax_statement',
    entityId: row.id,
    after: { totalHt: s.totalHt, totalTva: s.totalTva, gap, reference: body.reference },
    reason: body.gapExplanation ?? null,
  });
  return { status: 'FILED', filedOn: body.filedOn };
}

/** Opens a new statement next to the filed one, which stays as it was sent. */
export async function rectifyStatement(
  deps: Deps,
  ctx: TenantContext,
  tx: TenantTx,
  target: Target,
  reason: string,
): Promise<{ status: 'OPEN'; revision: number }> {
  const s = await statementOf(deps, tx, ctx, target);
  if (s.row?.status !== 'FILED') throw new AppError('resource.invalid_state');
  const revision = s.row.revision + 1;
  const row = await tx.taxStatement.create({ data: newRow(ctx, s, revision) });
  await recordAudit(tx, ctx, {
    action: `fiscal.${NAMES[target.kind]}.rectification_opened`,
    entityType: 'tax_statement',
    entityId: row.id,
    after: { rectifies: s.row.id },
    reason,
  });
  return { status: 'OPEN', revision };
}
