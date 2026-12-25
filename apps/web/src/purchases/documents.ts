import type { Paper } from '@zaki/ui';
import type { api } from '@zaki/contracts';

export type PurchaseType = api.PurchaseDocumentType;
export type Purchase = api.PurchaseDocument;
export type PurchaseSummary = api.PurchaseDocumentSummary;

/** Where each paper lives, and its colour. A credit note sits among the invoices. */
export const KINDS: Record<PurchaseType, { path: string; paper: Paper }> = {
  BON_COMMANDE: { path: '/purchases/orders', paper: 'bc' },
  BON_RECEPTION: { path: '/purchases/receipts', paper: 'bl' },
  FACTURE_FOURNISSEUR: { path: '/purchases/invoices', paper: 'facture' },
  AVOIR_FOURNISSEUR: { path: '/purchases/invoices', paper: 'avoir' },
};
export const SUPPLIERS = '/purchases/suppliers';

export const hrefOf = (document: { type: PurchaseType; id: string }): string =>
  `${KINDS[document.type].path}/${document.id}`;

type Next = 'BON_RECEPTION' | 'FACTURE_FOURNISSEUR' | 'AVOIR_FOURNISSEUR';
/** What a validated paper leads to, the usual step first. */
export const NEXT: Record<PurchaseType, readonly Next[]> = {
  BON_COMMANDE: ['BON_RECEPTION', 'FACTURE_FOURNISSEUR'],
  BON_RECEPTION: ['FACTURE_FOURNISSEUR'],
  FACTURE_FOURNISSEUR: [],
  AVOIR_FOURNISSEUR: [],
};
