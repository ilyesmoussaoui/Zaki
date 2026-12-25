import { z } from 'zod';
import {
  customerStatementPrint,
  paymentReceiptPrint,
  purchaseDocumentPrint,
  stockSlipPrint,
  zClosingPrint,
} from './other-documents.js';
import { salesDocumentPrint } from './sales-document.js';

export * from './other-documents.js';
export * from './sales-document.js';
export {
  documentRef,
  paymentMode,
  printCustomField,
  printLot,
  printParty,
  printProof,
  printTransport,
  type DocumentRef,
  type PrintLot,
  type PaymentMode,
  type PrintParty,
  type PrintPartyInput,
  type PrintProof,
  type PrintTransport,
} from './common.js';

/**
 * Everything a page shows. The owning module builds it from its own frozen rows; this package
 * never sees a database.
 */
export const printSnapshot = z.discriminatedUnion('type', [
  salesDocumentPrint,
  paymentReceiptPrint,
  purchaseDocumentPrint,
  stockSlipPrint,
  customerStatementPrint,
  zClosingPrint,
]);
export type PrintSnapshot = z.infer<typeof printSnapshot>;
export type PrintSnapshotInput = z.input<typeof printSnapshot>;
