import { api } from '@zaki/contracts';
import { route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { ScfDeps } from './ports.js';
import * as entries from './use-cases/entries.js';
import * as facts from './use-cases/facts.js';
import * as lettering from './use-cases/lettering.js';
import * as periods from './use-cases/periods.js';
import * as reports from './use-cases/reports.js';
import * as setup from './use-cases/setup.js';
import { acceptUninvoiced, getUninvoiced } from './use-cases/uninvoiced.js';

export const routes = (deps: ScfDeps): Route[] => [
  route(api.accountingSetup.get, (_, ctx) => setup.getSetup(deps, ctx)),
  routeOnce(api.accountingSetup.open, ({ body }, ctx, tx) => setup.openBooks(body, ctx, tx)),
  route(api.glAccounts.list, (_, ctx) => setup.listAccounts(deps, ctx)),
  routeOnce(api.glAccounts.create, ({ body }, ctx, tx) => setup.createAccount(body, ctx, tx)),
  route(api.glAccounts.update, ({ params, body }, ctx) =>
    setup.updateAccount(deps, params.id, body, ctx),
  ),
  route(api.postingRules.list, (_, ctx) => setup.listRules(deps, ctx)),
  route(api.postingRules.update, ({ params, body }, ctx) =>
    setup.updateRule(deps, params.id, body, ctx),
  ),

  route(api.journalEntries.list, ({ query }, ctx) => entries.listEntries(deps, query, ctx)),
  route(api.journalEntries.get, ({ params }, ctx) => entries.getEntry(deps, params.id, ctx)),
  routeOnce(api.journalEntries.create, ({ body }, ctx, tx) =>
    entries.createEntry(deps, body, ctx, tx),
  ),
  route(api.journalEntries.update, ({ params, body }, ctx) =>
    entries.updateEntry(deps, params.id, body, ctx),
  ),
  route(api.journalEntries.remove, ({ params }, ctx) => entries.removeEntry(deps, params.id, ctx)),
  routeOnce(api.journalEntries.post, ({ params, body }, ctx, tx) =>
    entries.postDraft(deps, params.id, body.version, ctx, tx),
  ),
  routeOnce(api.journalEntries.reverse, ({ params, body }, ctx, tx) =>
    entries.reverseEntry(deps, params.id, body, ctx, tx),
  ),
  route(api.journalEntries.partners, ({ query }, ctx) =>
    entries.searchPartners(deps, query.q, ctx),
  ),

  route(api.accountingFacts.list, ({ query }, ctx) => facts.listFacts(deps, query, ctx)),
  route(api.accountingFacts.preview, ({ params }, ctx) => facts.previewFact(deps, params.id, ctx)),
  route(api.accountingFacts.post, ({ body }, ctx) => facts.postBatch(deps, body, ctx)),
  route(api.accountingFacts.skip, ({ params, body }, ctx) =>
    facts.skipFact(deps, params.id, body.reason, ctx),
  ),

  route(api.accountLedger.get, ({ query }, ctx) => reports.getLedger(deps, query, ctx)),
  route(api.trialBalance.get, ({ query }, ctx) => reports.getTrialBalance(deps, query, ctx)),
  route(api.trialBalance.partners, ({ query }, ctx) => reports.getPartnerBalance(deps, query, ctx)),
  route(api.accountingControls.get, ({ query }, ctx) => reports.getControls(deps, query.asOf, ctx)),
  route(api.financialStatements.get, ({ query }, ctx) => reports.getStatements(deps, query, ctx)),
  route(api.accountingExports.get, ({ params, query }, ctx) =>
    reports.exportFile(deps, params.kind, query, ctx),
  ),
  route(api.accountantPortal.get, (_, ctx) => reports.getPortal(deps, ctx)),

  route(api.lettering.partners, ({ query }, ctx) =>
    lettering.letteringPartners(deps, query.accountId, ctx),
  ),
  route(api.lettering.lines, ({ query }, ctx) => lettering.letteringLines(deps, query, ctx)),
  routeOnce(api.lettering.create, ({ body }, ctx, tx) => lettering.letter(body, ctx, tx)),
  route(api.lettering.auto, ({ body }, ctx) => lettering.autoLetter(deps, body, ctx)),
  route(api.lettering.remove, ({ params }, ctx) => lettering.unletter(deps, params.id, ctx)),

  route(api.accountingPeriods.years, (_, ctx) => periods.listYears(deps, ctx)),
  route(api.accountingPeriods.close, ({ params, body }, ctx) =>
    periods.setPeriodStatus(deps, params.id, body.version, 'CLOSED', ctx),
  ),
  route(api.accountingPeriods.reopen, ({ params, body }, ctx) =>
    periods.setPeriodStatus(deps, params.id, body.version, 'OPEN', ctx),
  ),
  routeOnce(api.accountingPeriods.lock, ({ params, body }, ctx, tx) =>
    periods.lockPeriod(deps, params.id, body.version, ctx, tx),
  ),
  route(api.uninvoicedSales.get, ({ params }, ctx) => getUninvoiced(deps, params.id, ctx)),
  routeOnce(api.uninvoicedSales.accept, ({ params, body }, ctx, tx) =>
    acceptUninvoiced(deps, params.id, body, ctx, tx),
  ),
  routeOnce(api.accountingPeriods.closeYear, ({ params, body }, ctx, tx) =>
    periods.closeYear(params.id, body.version, ctx, tx),
  ),
];
