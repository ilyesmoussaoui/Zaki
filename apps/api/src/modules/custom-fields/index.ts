import { api, type FileAnswer } from '@zaki/contracts';
import { embeddedFontCss, type PdfRenderer } from '@zaki/print/node';
import type { Database } from '../../platform/database/index.js';
import {
  route,
  routeOnce,
  type ApiModule,
  type DossierContext,
} from '../../platform/kernel/index.js';
import type { CompanyPrintSource, PrintSources } from './ports.js';
import { createFieldUseCases } from './use-cases/fields.js';
import { asStaff, createPrintUseCases } from './use-cases/print.js';
import { createTemplateUseCases } from './use-cases/templates.js';

export { customFieldsToSave, freezeCustomFields, readCustomFields } from './values.js';
export type { CompanyPrintSource, PrintSources } from './ports.js';

export interface CustomFieldsDeps {
  readonly db: Database;
  readonly company: CompanyPrintSource;
  readonly sources: Partial<PrintSources>;
  readonly renderer: PdfRenderer | null;
}

/**
 * The copy of a sales document that its client downloads. PDF, or a page to print where the
 * installation has no PDF service. The caller has checked that it is theirs.
 */
export function createClientCopies(deps: CustomFieldsDeps) {
  const print = createPrintUseCases({ ...deps, fontCss: embeddedFontCss });
  return (dossier: DossierContext, documentId: string, locale: 'fr' | 'ar'): Promise<FileAnswer> =>
    print.salesDocument({ dossier, scope: dossier, journal: async () => undefined }, documentId, {
      locale,
      paper: 'A4',
      format: deps.renderer ? 'pdf' : 'html',
      channel: 'PDF',
    });
}

export function createCustomFields(deps: CustomFieldsDeps): ApiModule {
  const print = createPrintUseCases({ ...deps, fontCss: embeddedFontCss });
  const templates = createTemplateUseCases({ db: deps.db, fontCss: embeddedFontCss });
  const fields = createFieldUseCases({ db: deps.db });
  const { customFields, prints, printTemplates } = api;
  return {
    name: 'custom-fields',
    routes: [
      route(customFields.list, ({ query }, ctx) => fields.list(ctx, query)),
      routeOnce(customFields.create, ({ body }, ctx, tx) => fields.create(tx, ctx, body)),
      route(customFields.update, ({ params, body }, ctx) => fields.update(ctx, params.id, body)),
      route(customFields.reorder, ({ body }, ctx) => fields.reorder(ctx, body)),
      route(customFields.archive, ({ params, body }, ctx) =>
        fields.archive(ctx, params.id, body.version),
      ),
      route(customFields.restore, ({ params, body }, ctx) =>
        fields.restore(ctx, params.id, body.version),
      ),
      route(prints.salesDocument, ({ params, body }, ctx) =>
        print.salesDocument(asStaff(ctx), params.id, body),
      ),
      route(prints.payment, ({ params, body }, ctx) => print.payment(ctx, params.id, body)),
      route(prints.dailyClosing, ({ params, body }, ctx) =>
        print.dailyClosing(ctx, params.id, body),
      ),
      route(prints.stockTransfer, ({ params, body }, ctx) =>
        print.stockTransfer(ctx, params.id, body),
      ),
      route(prints.purchaseDocument, ({ params, body }, ctx) =>
        print.purchaseDocument(ctx, params.id, body),
      ),
      route(prints.clientStatement, ({ params, body }, ctx) =>
        print.clientStatement(ctx, params.id, body),
      ),
      route(printTemplates.list, (_, ctx) => templates.list(ctx)),
      route(printTemplates.starter, ({ query }, ctx) => templates.starter(ctx, query)),
      route(printTemplates.preview, ({ body }, ctx) => templates.preview(ctx, body)),
      route(printTemplates.get, ({ params }, ctx) => templates.get(ctx, params.id)),
      routeOnce(printTemplates.create, ({ body }, ctx, tx) => templates.create(tx, ctx, body)),
      routeOnce(printTemplates.publish, ({ params, body }, ctx, tx) =>
        templates.publish(tx, ctx, params.id, body),
      ),
      route(printTemplates.update, ({ params, body }, ctx) =>
        templates.update(ctx, params.id, body),
      ),
      route(printTemplates.archive, ({ params, body }, ctx) =>
        templates.archive(ctx, params.id, body.version),
      ),
    ],
  };
}
