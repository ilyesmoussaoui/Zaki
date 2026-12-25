import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import { D, text4, type Money } from '../domain/money.js';

/** What a commission needs to know about a validated facture or avoir. An avoir carries positive amounts too. */
export interface CommissionFigures {
  readonly id: string;
  readonly number: string;
  readonly type: 'FACTURE' | 'AVOIR';
  /** The facture that an avoir corrects. */
  readonly correctsId: string | null;
  readonly partnerId: string;
  readonly salesRepId: string | null;
  readonly totalHt: string;
  readonly totalTtc: string;
  /** Deposit on crates and bottles. Part of the debt, but nobody sold it. */
  readonly packagingDeposit: string;
  /** Null until every line has a cost. Negative when it was sold at a loss. */
  readonly margin: string | null;
  readonly products: readonly {
    /** Null for a line of free text. */
    readonly productId: string | null;
    readonly ht: string;
  }[];
}

export async function commissionFigures(
  tx: TenantTx,
  { dossierId }: Pick<DossierContext, 'dossierId'>,
  documentIds: readonly string[],
): Promise<Map<string, CommissionFigures>> {
  const rows = await tx.salesDocument.findMany({
    where: {
      dossierId,
      id: { in: [...new Set(documentIds)] },
      type: { in: ['FACTURE', 'AVOIR'] },
      status: 'VALIDATED',
    },
    select: {
      id: true,
      number: true,
      type: true,
      correctsId: true,
      partnerId: true,
      salesRepId: true,
      totalHt: true,
      totalTtc: true,
      packagingDepositTotal: true,
      marginTotal: true,
      salesDocumentLines: { select: { productId: true, lineHt: true }, orderBy: { lineNo: 'asc' } },
    },
  });
  return new Map(
    rows.map((row) => {
      const products = new Map<string | null, Money>();
      for (const line of row.salesDocumentLines) {
        products.set(line.productId, D(line.lineHt).plus(products.get(line.productId) ?? 0));
      }
      return [
        row.id,
        {
          id: row.id,
          number: row.number ?? '',
          type: row.type === 'AVOIR' ? 'AVOIR' : 'FACTURE',
          correctsId: row.correctsId,
          partnerId: row.partnerId,
          salesRepId: row.salesRepId,
          totalHt: text4(D(row.totalHt)),
          totalTtc: text4(D(row.totalTtc)),
          packagingDeposit: text4(D(row.packagingDepositTotal)),
          margin: row.marginTotal === null ? null : text4(D(row.marginTotal)),
          products: [...products].map(([productId, ht]) => ({ productId, ht: text4(ht) })),
        },
      ];
    }),
  );
}
