import type {
  CustomerStatementPrintInput,
  PaymentReceiptPrintInput,
  PrintPartyInput,
  PurchaseDocumentPrintInput,
  SalesDocumentPrintInput,
  StockSlipPrintInput,
  ZClosingPrintInput,
} from '@zaki/print';
import type { TenantTx } from '../../platform/database/index.js';
import type { DossierContext } from '../../platform/kernel/index.js';

/** What the current company puts on paper. Implemented by `company`. */
export type CompanyPrintSource = (
  tx: TenantTx,
  ctx: DossierContext,
) => Promise<{
  readonly party: PrintPartyInput;
  /** PNG or JPEG, as a data URI. */
  readonly logo: string | null;
}>;

type WithoutCompany<T extends { company: unknown }> = Omit<T, 'company'>;
type Source<T> = (tx: TenantTx, ctx: DossierContext, id: string) => Promise<T | null>;

/**
 * Each module that owns a document turns its rows into a snapshot, and answers null when there
 * is none. The shapes are in packages/print/src/model, with the column each field comes from.
 * The company is added here, except on sales documents, which froze their own parties.
 */
export interface PrintSources {
  readonly salesDocument: Source<
    Omit<SalesDocumentPrintInput, 'customFields'> & {
      /** The JSONB column as it is. Labels, order and formats are added here. */
      readonly customFields: unknown;
    }
  >;
  readonly payment: Source<WithoutCompany<PaymentReceiptPrintInput>>;
  readonly dailyClosing: Source<WithoutCompany<ZClosingPrintInput>>;
  readonly stockTransfer: Source<WithoutCompany<StockSlipPrintInput>>;
  readonly purchaseDocument: Source<WithoutCompany<PurchaseDocumentPrintInput>>;
  /** `id` is the client. */
  readonly clientStatement: (
    tx: TenantTx,
    ctx: DossierContext,
    request: { readonly clientId: string; readonly from: string; readonly to: string },
  ) => Promise<WithoutCompany<CustomerStatementPrintInput> | null>;
}
