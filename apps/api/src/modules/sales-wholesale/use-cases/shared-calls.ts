import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext, TenantContext } from '../../../platform/kernel/index.js';
import type { ClientTerms } from '../../catalog-colisage/index.js';
import type { Sales, SalesTotals } from '../contract.js';
import { D, text4 } from '../domain/money.js';
import { findClient } from '../repository/clients.js';

/** The price tier of a client, for the price check of the catalogue. */
export const clientTerms: ClientTerms = {
  async read(tx: TenantTx, ctx: TenantContext, clientId: string) {
    if (ctx.dossierId === null) return null;
    const client = await findClient(tx, ctx.dossierId, clientId);
    return client && { priceTierId: client.account.priceTierId };
  },
};

type Range = Parameters<Sales['totalsBetween']>[2];

export async function totalsBetween(
  tx: TenantTx,
  ctx: DossierContext,
  range: Range,
): Promise<SalesTotals> {
  const where = {
    dossierId: ctx.dossierId,
    chainId: range.chainId,
    sequenceNo: { gt: range.afterSequenceNo, lte: range.throughSequenceNo },
    status: 'VALIDATED' as const,
    type: { in: ['FACTURE' as const, 'AVOIR' as const] },
  };
  const amounts = await tx.salesDocument.groupBy({
    by: ['type'],
    where,
    _count: { _all: true },
    _sum: { totalHt: true, totalTva: true, totalTtc: true },
  });
  const rates = await tx.$queryRaw<{ code: string; rate: string; base: string; tva: string }[]>`
    SELECT t.tva_code AS code, t.tva_rate::text AS rate,
           sum(CASE d.type WHEN 'AVOIR' THEN -t.base_ht ELSE t.base_ht END)::text AS base,
           sum(CASE d.type WHEN 'AVOIR' THEN -t.tva_amount ELSE t.tva_amount END)::text AS tva
      FROM sales_documents d
      JOIN sales_document_taxes t ON t.tenant_id = d.tenant_id AND t.document_id = d.id
     WHERE d.tenant_id = ${ctx.tenantId}::uuid AND d.dossier_id = ${ctx.dossierId}::uuid
       AND d.chain_id = ${range.chainId}::uuid AND d.sequence_no > ${range.afterSequenceNo}
       AND d.sequence_no <= ${range.throughSequenceNo} AND d.type IN ('FACTURE', 'AVOIR')
     GROUP BY t.tva_code, t.tva_rate
     ORDER BY t.tva_rate DESC, t.tva_code`;
  const end = (type: 'FACTURE' | 'AVOIR', sequenceNo: 'asc' | 'desc') =>
    tx.salesDocument.findFirst({
      where: { ...where, type },
      orderBy: { sequenceNo },
      select: { number: true },
    });
  const of = (type: 'FACTURE' | 'AVOIR') => {
    const found = amounts.find((a) => a.type === type);
    const text = (value: { toFixed(places: number): string } | null | undefined) =>
      value?.toFixed(4) ?? '0.0000';
    return {
      count: found?._count._all ?? 0,
      ht: text(found?._sum.totalHt),
      tva: text(found?._sum.totalTva),
      ttc: text(found?._sum.totalTtc),
    };
  };
  const numbers: SalesTotals['numbers'][number][] = [];
  for (const documentType of ['FACTURE', 'AVOIR'] as const) {
    const first = (await end(documentType, 'asc'))?.number;
    const last = (await end(documentType, 'desc'))?.number;
    if (first && last) numbers.push({ documentType, first, last });
  }
  const sales = of('FACTURE');
  const avoirs = of('AVOIR');
  return {
    salesCount: sales.count,
    avoirCount: avoirs.count,
    salesHt: sales.ht,
    salesTva: sales.tva,
    salesTtc: sales.ttc,
    avoirHt: avoirs.ht,
    avoirTva: avoirs.tva,
    avoirTtc: avoirs.ttc,
    byRate: rates.map(({ code, rate, base, tva }) => ({
      tvaCode: code,
      rate: text4(D(rate)),
      baseHt: text4(D(base)),
      tva: text4(D(tva)),
    })),
    numbers,
  };
}

export async function flagBouncedCheck(
  tx: TenantTx,
  ctx: DossierContext,
  { partnerId }: { readonly partnerId: string },
): Promise<void> {
  await tx.customerAccount.updateMany({
    where: { dossierId: ctx.dossierId, partnerId },
    data: { flaggedForBouncedCheck: true },
  });
}
