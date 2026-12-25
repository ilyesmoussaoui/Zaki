import { api, PAPERS } from '@zaki/contracts';
import { printsWithValidation } from '../desk/print-choice.js';
import { usePrintNow, type Printable } from '../shared/printing.js';
import type { SalesDocument } from './documents.js';

export const printableOf = ({ id }: Pick<SalesDocument, 'id'>): Printable => ({
  endpoint: api.prints.salesDocument,
  id,
  papers: PAPERS,
});

/** The second half of F9. The drawer opens when cash was taken. */
export function usePrintValidated() {
  const print = usePrintNow();
  return (document: SalesDocument, paid = false) => {
    if (printsWithValidation()) void print({ ...printableOf(document), opensDrawer: paid });
  };
}
