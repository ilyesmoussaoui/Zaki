import { api } from '@zaki/contracts';
import { embeddedFontCss, type PdfRenderer } from '@zaki/print/node';
import type { Database } from '../../platform/database/index.js';
import { route, routeOnce, type ApiModule } from '../../platform/kernel/index.js';
import type { CompanyPrintSource, PrintSources } from './ports.js';
import { createPrintUseCases } from './use-cases/print.js';
import { createTemplateUseCases } from './use-cases/templates.js';

export type { CompanyPrintSource, PrintSources } from './ports.js';

export function createCustomFields(deps: {
  readonly db: Database;
  readonly company: CompanyPrintSource;
  readonly sources: Partial<PrintSources>;
  readonly renderer: PdfRenderer | null;
}): ApiModule {
  const print = createPrintUseCases({ ...deps, fontCss: embeddedFontCss });
  const templates = createTemplateUseCases({ db: deps.db, fontCss: embeddedFontCss });
  const { prints, printTemplates } = api;
  return {
    name: 'custom-fields',
    routes: [
      route(prints.salesDocument, ({ params, body }, ctx) =>
        print.salesDocument(ctx, params.id, body),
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
