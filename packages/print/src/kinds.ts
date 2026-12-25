import type { PrintSnapshot } from './model/index.js';

/** `paper_format` in the database. */
export const PAPERS = ['A4', 'A5', 'THERMAL_80', 'THERMAL_58'] as const;
export type Paper = (typeof PAPERS)[number];
export const isThermal = (paper: Paper): paper is 'THERMAL_80' | 'THERMAL_58' =>
  paper === 'THERMAL_80' || paper === 'THERMAL_58';
/** Printable dots across the roll at 203 dpi. One CSS pixel is one dot. */
export const THERMAL_DOTS = { THERMAL_80: 576, THERMAL_58: 384 } as const;

/** Layouts a tenant may replace: `print_document_kind`, without the payslip. */
export const TEMPLATE_KINDS = [
  'DEVIS',
  'BC',
  'BL',
  'FACTURE',
  'AVOIR',
  'THERMAL_RECEIPT',
  'LOADING_MANIFEST',
  'TRANSFER_SLIP',
  'PAYMENT_RECEIPT',
  'CUSTOMER_STATEMENT',
  'Z_REPORT',
] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

/** `null` for the documents that only have the standard layout: orders and receipts of goods. */
export function templateKindOf(snapshot: PrintSnapshot, paper: Paper): TemplateKind | null {
  switch (snapshot.type) {
    case 'SALES_DOCUMENT':
      return isThermal(paper) ? 'THERMAL_RECEIPT' : snapshot.documentType;
    case 'PAYMENT_RECEIPT':
      return 'PAYMENT_RECEIPT';
    case 'STOCK_SLIP':
      return slipKind(snapshot.slipType);
    case 'CUSTOMER_STATEMENT':
      return 'CUSTOMER_STATEMENT';
    case 'Z_CLOSING':
      return 'Z_REPORT';
    case 'PURCHASE_DOCUMENT':
      return null;
  }
}
const slipKind = (type: 'LOADING' | 'UNLOADING' | 'TRANSFER') =>
  type === 'TRANSFER' ? 'TRANSFER_SLIP' : 'LOADING_MANIFEST';
