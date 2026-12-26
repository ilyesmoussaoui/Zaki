import { api } from '@zaki/contracts';
import { z } from 'zod';
import type { TenantTx } from '../../platform/database/index.js';
import {
  decodeCursor,
  inDossier,
  route,
  routeOnce,
  type Route,
  type TenantContext,
} from '../../platform/kernel/index.js';
import { listClients, readClient } from './repository/clients.js';
import type { SalesDeps } from './ports.js';
import { clientUseCases } from './use-cases/clients.js';
import { conversionUseCases } from './use-cases/conversions.js';
import { creditNoteUseCases } from './use-cases/credit-notes.js';
import { draftingUseCases } from './use-cases/drafting.js';
import { draftUseCases } from './use-cases/drafts.js';
import { receivableUseCases } from './use-cases/receivables.js';
import { createRep, listReps, readRep, updateRep } from './use-cases/reps.js';
import { validationUseCases } from './use-cases/validate.js';
import { viewUseCases } from './use-cases/view.js';

const clientCursor = z.tuple([z.string(), z.uuid()]);

export function salesRoutes(deps: SalesDeps): Route[] {
  const clients = clientUseCases(deps);
  const receivables = receivableUseCases(deps);
  const drafting = draftingUseCases(deps);
  const drafts = draftUseCases(drafting);
  const conversions = conversionUseCases(deps, drafting);
  const creditNotes = creditNoteUseCases(deps);
  const { validate } = validationUseCases(deps);
  const view = viewUseCases(deps);
  const within = <T>(ctx: TenantContext, work: (tx: TenantTx) => Promise<T>) =>
    deps.db.withTenant(ctx, work);
  return [
    route(api.salesReps.list, ({ query }, ctx) => within(ctx, (tx) => listReps(tx, ctx, query))),
    route(api.salesReps.get, ({ params }, ctx) => within(ctx, (tx) => readRep(tx, ctx, params.id))),
    routeOnce(api.salesReps.create, ({ body }, ctx, tx) => createRep(tx, ctx, body)),
    route(api.salesReps.update, ({ params, body }, ctx) =>
      within(ctx, (tx) => updateRep(tx, ctx, params.id, body)),
    ),
    route(api.clients.list, ({ query: { cursor, ...filter } }, ctx) =>
      within(ctx, (tx) =>
        listClients(tx, inDossier(ctx), {
          ...filter,
          after: cursor === undefined ? undefined : decodeCursor(clientCursor, cursor),
        }),
      ),
    ),
    route(api.clients.get, ({ params }, ctx) =>
      within(ctx, (tx) => readClient(tx, inDossier(ctx), params.id)),
    ),
    routeOnce(api.clients.create, ({ body }, ctx, tx) => clients.create(tx, ctx, body)),
    route(api.clients.open, ({ params }, ctx) =>
      within(ctx, (tx) => clients.open(tx, ctx, params.id)),
    ),
    route(api.clients.update, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.update(tx, ctx, params.id, body)),
    ),
    route(api.clients.block, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.block(tx, ctx, params.id, body)),
    ),
    route(api.clients.unblock, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.unblock(tx, ctx, params.id, body)),
    ),
    route(api.clients.archive, ({ params, body }, ctx) =>
      within(ctx, (tx) => clients.archive(tx, ctx, params.id, body)),
    ),
    routeOnce(api.clients.setOpeningBalance, async ({ params, body }, ctx, tx) => {
      await clients.setOpeningBalance(tx, ctx, params.id, body);
      return receivables.exposure(tx, inDossier(ctx), params.id);
    }),
    route(api.clients.verifications, ({ params }, ctx) =>
      within(ctx, (tx) => clients.verifications(tx, ctx, params.id)),
    ),
    routeOnce(api.clients.verify, ({ params, body }, ctx, tx) =>
      clients.verify(tx, ctx, params.id, body),
    ),
    route(api.clients.taxExemptions, ({ params }, ctx) =>
      within(ctx, (tx) => clients.taxExemptions(tx, ctx, params.id)),
    ),
    routeOnce(api.clients.addTaxExemption, ({ params, body }, ctx, tx) =>
      clients.addTaxExemption(tx, ctx, params.id, body),
    ),

    route(api.clients.exposure, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.exposure(tx, inDossier(ctx), params.id)),
    ),
    route(api.clients.statement, ({ params, query }, ctx) =>
      within(ctx, (tx) => receivables.statement(tx, inDossier(ctx), params.id, query)),
    ),
    route(api.clients.aging, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.clientAging(tx, inDossier(ctx), params.id)),
    ),
    route(api.clients.openItems, ({ params }, ctx) =>
      within(ctx, (tx) => receivables.openItems(tx, inDossier(ctx), params.id)),
    ),
    route(api.receivables.aging, ({ query }, ctx) =>
      within(ctx, (tx) => receivables.aging(tx, inDossier(ctx), query)),
    ),

    route(api.salesDocuments.list, ({ query }, ctx) =>
      within(ctx, (tx) => view.list(tx, ctx, query)),
    ),
    // Before `get`, whose path also matches this one.
    route(api.salesDocuments.recapCandidates, ({ query }, ctx) =>
      within(ctx, (tx) => conversions.recapCandidates(tx, inDossier(ctx), query)),
    ),
    route(api.salesDocuments.get, ({ params }, ctx) =>
      within(ctx, (tx) => view.document(tx, ctx, params.id)),
    ),
    routeOnce(api.salesDocuments.create, async ({ body }, ctx, tx) =>
      view.document(tx, ctx, await drafts.create(tx, inDossier(ctx), body)),
    ),
    route(api.salesDocuments.save, ({ params, body }, ctx) =>
      within(ctx, async (tx) => {
        await drafts.save(tx, inDossier(ctx), params.id, body);
        return view.document(tx, ctx, params.id);
      }),
    ),
    route(api.salesDocuments.discard, ({ params, body }, ctx) =>
      within(ctx, (tx) => drafts.discard(tx, inDossier(ctx), params.id, body)),
    ),
    routeOnce(api.salesDocuments.validate, async ({ params, body }, ctx, tx) => {
      const receipts = await validate(tx, ctx, params.id, body);
      return {
        document: await view.document(tx, ctx, params.id),
        receipts: receipts.map(({ settled, amountDue, ...receipt }) => ({
          ...receipt,
          amount: settled,
          cashDue: amountDue,
        })),
      };
    }),
    routeOnce(api.salesDocuments.convert, async ({ params, body }, ctx, tx) =>
      view.document(tx, ctx, await conversions.convert(tx, inDossier(ctx), params.id, body)),
    ),
    route(api.salesDocuments.close, ({ params, body }, ctx) =>
      within(ctx, async (tx) => {
        await conversions.close(tx, ctx, params.id, body.reason);
        return view.document(tx, ctx, params.id);
      }),
    ),
    routeOnce(api.salesDocuments.recap, async ({ body }, ctx, tx) =>
      view.document(tx, ctx, await conversions.recap(tx, inDossier(ctx), body)),
    ),
    routeOnce(api.salesDocuments.creditNote, async ({ params, body }, ctx, tx) =>
      view.document(tx, ctx, await creditNotes.create(tx, inDossier(ctx), params.id, body)),
    ),
  ];
}
