import type { $Enums } from '../../../platform/database/index.js';

/** Accounting entries are written in French, as the SCF journals are. */
export const OPERATION_LABELS: Readonly<Record<$Enums.StockOperationType, string>> = {
  OPENING: 'Stock initial',
  PURCHASE_RECEIPT: 'Réception d’achat',
  PURCHASE_RETURN: 'Retour au fournisseur',
  SALE_ISSUE: 'Sortie sur vente',
  SALE_RETURN: 'Retour de client',
  TRANSFER_OUT: 'Transfert, sortie',
  TRANSFER_IN: 'Transfert, entrée',
  VAN_LOADING: 'Chargement de camion',
  VAN_UNLOADING: 'Déchargement de camion',
  ADJUSTMENT: 'Correction de stock',
  INVENTORY_COUNT: 'Écart d’inventaire',
  LOSS: 'Perte',
  COST_REVALUATION: 'Réévaluation du coût',
  COST_ASSIGNMENT: 'Coût des ventes en tournée',
  REVERSAL: 'Annulation de mouvement',
};
