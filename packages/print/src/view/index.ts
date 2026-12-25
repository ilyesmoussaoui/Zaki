import type { PrintSnapshot } from '../model/index.js';
import { labelsFor, type PrintLocale } from './format.js';
import { purchaseDocumentView, stockSlipView } from './goods-documents.js';
import { customerStatementView, paymentReceiptView, zClosingView } from './money-documents.js';
import { salesDocumentView } from './sales-document.js';
import type { DocumentView } from './types.js';

export { PrintDataError } from './errors.js';
export type { PrintLocale } from './format.js';
export type { DocumentView } from './types.js';

function build(snapshot: PrintSnapshot, locale: PrintLocale): DocumentView {
  switch (snapshot.type) {
    case 'SALES_DOCUMENT':
      return salesDocumentView(snapshot, locale);
    case 'PAYMENT_RECEIPT':
      return paymentReceiptView(snapshot, locale);
    case 'PURCHASE_DOCUMENT':
      return purchaseDocumentView(snapshot, locale);
    case 'STOCK_SLIP':
      return stockSlipView(snapshot, locale);
    case 'CUSTOMER_STATEMENT':
      return customerStatementView(snapshot, locale);
    case 'Z_CLOSING':
      return zClosingView(snapshot, locale);
  }
}

/** Every value a template can show, as finished text in the page's language. */
export function buildView(snapshot: PrintSnapshot, locale: PrintLocale): DocumentView {
  const built = build(snapshot, locale);
  return {
    ...built,
    view: {
      ...built.view,
      isTinted: built.paperColour !== 'sheet',
      t: labelsFor(locale),
    },
  };
}
