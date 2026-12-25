import type { api } from '@zaki/contracts';
import { prorata, toAmount } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import { inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import type { Deps } from '../ports.js';

type View = z.input<typeof api.tvaProrata.get.response>;

/** From the sales of the year before, which is all that is known when a year begins. */
async function proposal(tx: TenantTx, dossierId: string, year: number): Promise<string | null> {
  const [row] = await tx.$queryRaw<
    { taxable: Prisma.Decimal | null; exempt: Prisma.Decimal | null }[]
  >`SELECT sum(base_ht) FILTER (WHERE rate > 0) AS taxable,
           sum(base_ht) FILTER (WHERE coalesce(rate, 0) = 0) AS exempt
      FROM tax_entries
     WHERE dossier_id = ${dossierId}::uuid AND kind = 'TVA_COLLECTED'
       AND tax_point_date >= make_date(${year - 1}::int, 1, 1)
       AND tax_point_date < make_date(${year}::int, 1, 1)`;
  const found = prorata(row?.taxable?.toFixed(4) ?? '0', row?.exempt?.toFixed(4) ?? '0');
  return found && toAmount(found);
}

async function view(tx: TenantTx, dossierId: string, year: number): Promise<View> {
  const row = await tx.dossierProrata.findFirst({ where: { dossierId, year } });
  return {
    year,
    rate: row?.rate.toFixed(4) ?? null,
    proposedRate: await proposal(tx, dossierId, year),
  };
}

export const readProrata = (deps: Deps, ctx: TenantContext, year: number): Promise<View> =>
  deps.db.withTenant(ctx, (tx) => view(tx, inDossier(ctx).dossierId, year));

export const setProrata = (
  deps: Deps,
  ctx: TenantContext,
  year: number,
  rate: string,
): Promise<View> =>
  deps.db.withTenant(ctx, async (tx) => {
    const { tenantId, dossierId } = inDossier(ctx);
    const before = await view(tx, dossierId, year);
    await tx.dossierProrata.createMany({
      data: [{ tenantId, dossierId, year, rate }],
      skipDuplicates: true,
    });
    await tx.dossierProrata.updateMany({ where: { dossierId, year }, data: { rate } });
    await recordAudit(tx, ctx, {
      action: 'fiscal.prorata.set',
      entityType: 'dossier',
      entityId: dossierId,
      before: { year, rate: before.rate },
      after: { year, rate: toAmount(rate) },
    });
    return view(tx, dossierId, year);
  });
