import {
  api,
  type Endpoint,
  type FileAnswer,
  type Paper,
  type TemplateKind,
} from '@zaki/contracts';
import { renderDocument } from '@zaki/print';
import { previewSample } from '@zaki/print/check';
import { route } from '@zaki/ui/testing';
import type { MockArea } from './kit.js';
import { embeddedFonts } from './print-templates.js';

const page = async (
  kind: TemplateKind,
  { paper, locale }: { paper: Paper; locale: 'fr' | 'ar' },
): Promise<FileAnswer> => {
  const fontCss = await embeddedFonts();
  const { html } = renderDocument(previewSample(kind), { locale, paper, fontCss });
  return { name: `${kind}.html`, mimeType: 'text/html', bytes: new TextEncoder().encode(html) };
};

/** The real layouts, filled with the sample documents of the print engine. */
export const prints: MockArea = () => {
  const always = (endpoint: Endpoint, kind: TemplateKind) =>
    route(endpoint as typeof api.prints.payment, ({ body }) => page(kind, body));
  return [
    route(api.prints.salesDocument, ({ body }) =>
      page(body.paper.startsWith('THERMAL') ? 'THERMAL_RECEIPT' : 'FACTURE', body),
    ),
    always(api.prints.payment, 'PAYMENT_RECEIPT'),
    always(api.prints.dailyClosing, 'Z_REPORT'),
    always(api.prints.stockTransfer, 'TRANSFER_SLIP'),
    always(api.prints.purchaseDocument, 'BC'),
    always(api.prints.clientStatement, 'CUSTOMER_STATEMENT'),
  ];
};
