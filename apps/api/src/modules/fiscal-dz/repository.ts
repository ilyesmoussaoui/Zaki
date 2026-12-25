import type { TenantTx } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';
import type { DossierScope } from './ports.js';

export function requireDossier(scope: DossierScope): string {
  if (!scope.dossierId) throw new AppError('request.dossier_required');
  return scope.dossierId;
}

/** The company in use, and the only machine that may write its legal records. */
export async function dossierNode(tx: TenantTx, scope: DossierScope) {
  const dossierId = requireDossier(scope);
  const dossier = await tx.dossier.findFirst({
    where: { id: dossierId },
    select: { homeNodeId: true },
  });
  if (!dossier) throw new AppError('resource.not_found');
  if (!dossier.homeNodeId) throw new AppError('fiscal.node_missing');
  return { dossierId, nodeId: dossier.homeNodeId };
}
