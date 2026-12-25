import { isThermal, type Paper, type TemplateKind } from '../kinds.js';
import type { PrintSnapshot } from '../model/index.js';
import type { TemplateSource } from './base.js';
import {
  customerStatementSheet,
  paymentReceiptSheet,
  purchaseSheet,
  stockSlipSheet,
  zClosingSheet,
} from './other-sheets.js';
import { salesSheet } from './sales-sheet.js';
import {
  paymentReceiptThermal,
  salesThermal,
  stockSlipThermal,
  zClosingThermal,
} from './thermal.js';

export type { TemplateSource } from './base.js';

/** The layout every customer has. The statement and purchases exist on sheets only. */
export function standardTemplate(snapshot: PrintSnapshot, paper: Paper): TemplateSource {
  const thermal = isThermal(paper);
  switch (snapshot.type) {
    case 'SALES_DOCUMENT':
      return thermal ? salesThermal : salesSheet;
    case 'PAYMENT_RECEIPT':
      return thermal ? paymentReceiptThermal : paymentReceiptSheet;
    case 'STOCK_SLIP':
      return thermal ? stockSlipThermal : stockSlipSheet;
    case 'Z_CLOSING':
      return thermal ? zClosingThermal : zClosingSheet;
    case 'CUSTOMER_STATEMENT':
      return onSheet(paper, customerStatementSheet);
    case 'PURCHASE_DOCUMENT':
      return onSheet(paper, purchaseSheet);
  }
}

export class PaperNotSupportedError extends Error {
  override readonly name = 'PaperNotSupportedError';
}
function onSheet(paper: Paper, template: TemplateSource): TemplateSource {
  if (isThermal(paper)) throw new PaperNotSupportedError(paper);
  return template;
}

/** Papers a tenant can choose for each kind of template. */
export const PAPERS_OF_KIND: Readonly<Record<TemplateKind, readonly Paper[]>> = {
  DEVIS: ['A4', 'A5'],
  BC: ['A4', 'A5'],
  BL: ['A4', 'A5'],
  FACTURE: ['A4', 'A5'],
  AVOIR: ['A4', 'A5'],
  THERMAL_RECEIPT: ['THERMAL_80', 'THERMAL_58'],
  LOADING_MANIFEST: ['A4', 'A5', 'THERMAL_80', 'THERMAL_58'],
  TRANSFER_SLIP: ['A4', 'A5', 'THERMAL_80', 'THERMAL_58'],
  PAYMENT_RECEIPT: ['A4', 'A5', 'THERMAL_80', 'THERMAL_58'],
  CUSTOMER_STATEMENT: ['A4'],
  Z_REPORT: ['A4', 'THERMAL_80', 'THERMAL_58'],
};
