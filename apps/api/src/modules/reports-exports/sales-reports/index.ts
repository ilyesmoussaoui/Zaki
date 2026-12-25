import { api } from '@zaki/contracts';
import { route, type ApiModule } from '../../../platform/kernel/index.js';
import { readMarginReport, readSalesReport, type ReportDeps } from './reports.js';

export const createSalesReports = (deps: ReportDeps): ApiModule => ({
  name: 'sales-reports',
  routes: [
    route(api.reports.sales, ({ query }, ctx) => readSalesReport(deps, ctx, query)),
    route(api.reports.margins, ({ query }, ctx) => readMarginReport(deps, ctx, query)),
  ],
});
