import {
  ALERT_CODES,
  ALERT_RULES,
  isOpen,
  withoutCosts,
  type AlertCode,
  type api,
} from '@zaki/contracts';
import { z } from 'zod';
import {
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../../platform/kernel/index.js';
import type { OwnerDeps } from '../ports.js';
import { listAlerts, type AlertRow } from '../repository/alerts.js';

/** Alerts of a closed module are not shown, and come back with it. */
export const readableCodes = (ctx: TenantContext, codes: readonly AlertCode[]): AlertCode[] =>
  codes.filter(
    (code) =>
      isOpen(ALERT_RULES[code].gate, ctx.entitlements) &&
      (!ALERT_RULES[code].revealsCost || ctx.can('inventory.cost.read')),
  );

export const presentAlerts = (
  rows: readonly AlertRow[],
  seesCost: boolean,
): z.input<typeof api.ownerAlert>[] =>
  rows.flatMap(({ id, at, facts: all }) => {
    const facts = seesCost ? all : withoutCosts(all);
    if (!facts) return [];
    const { code, data } = facts;
    return { id, code, severity: ALERT_RULES[code].severity, at: at.toISOString(), data };
  });

const cursorKey = z.object({ at: z.iso.datetime(), id: z.uuid() });

export async function readAlerts(
  deps: OwnerDeps,
  query: z.output<typeof api.ownerAlerts.list.query>,
  ctx: TenantContext,
): Promise<z.input<typeof api.ownerAlerts.list.response>> {
  const c = inDossier(ctx);
  const codes = readableCodes(ctx, query.code ? [query.code] : ALERT_CODES);
  const after = query.cursor === undefined ? undefined : decodeCursor(cursorKey, query.cursor);
  const rows = await deps.db.withTenant(ctx, (tx) =>
    listAlerts(tx, c, { codes, after, limit: query.limit }),
  );
  const shown = rows.slice(0, query.limit);
  const last = rows.length > query.limit ? shown.at(-1) : undefined;
  return {
    items: presentAlerts(shown, ctx.can('inventory.cost.read')),
    nextCursor: last ? encodeCursor({ at: last.at.toISOString(), id: last.id }) : null,
  };
}
