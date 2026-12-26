import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import { VAN_DOCUMENTS, yearsOf } from '../domain/series.js';
import type { CashVanDeps } from '../ports.js';
import type { NodeRow } from '../repository/devices.js';

/** The numbers a phone gives out by itself on one tour. */
export async function openVanSeries(
  deps: CashVanDeps,
  tx: TenantTx,
  company: DossierContext,
  node: Pick<NodeRow, 'id' | 'code'>,
  tourDate: string,
): Promise<void> {
  for (const fiscalYear of yearsOf(tourDate)) {
    for (const documentType of VAN_DOCUMENTS) {
      await deps.fiscal.openDeviceSeries(tx, company, {
        nodeId: node.id,
        documentType,
        fiscalYear,
        seriesCode: node.code,
      });
    }
  }
}
