import type { api } from '@zaki/contracts';
import type { Paper } from '@zaki/ui';

export type DocumentType = api.SalesDocumentType;
export type SalesDocument = api.SalesDocument;
export type SalesLine = api.SalesLine;

/** Where each paper of the chain lives, and its colour. */
export const KINDS: Record<DocumentType, { path: string; paper: Paper }> = {
  DEVIS: { path: '/sales/quotes', paper: 'devis' },
  BC: { path: '/sales/orders', paper: 'bc' },
  BL: { path: '/sales/deliveries', paper: 'bl' },
  FACTURE: { path: '/sales/invoices', paper: 'facture' },
  AVOIR: { path: '/sales/credit-notes', paper: 'avoir' },
};

export const hrefOf = (document: { type: DocumentType; id: string }): string =>
  `${KINDS[document.type].path}/${document.id}`;

type Next = 'BC' | 'BL' | 'FACTURE';
/** What a validated paper can become, the usual step first. */
export const NEXT: Record<DocumentType, readonly Next[]> = {
  DEVIS: ['BC', 'BL', 'FACTURE'],
  BC: ['BL', 'FACTURE'],
  BL: ['FACTURE'],
  FACTURE: [],
  AVOIR: [],
};
