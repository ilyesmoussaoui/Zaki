import type { api } from '@zaki/contracts';
import { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { toAmount } from '../domain/amounts.js';
import { autoMatches, nextLetter } from '../domain/lettering.js';
import { group, net } from '../domain/trial-balance.js';
import type { ScfDeps } from '../ports.js';
import * as queries from '../report-queries.js';
import * as repo from '../repository.js';
import * as present from './present.js';

export const lineCursor = z.strictObject({
  date: z.iso.date(),
  entryId: z.uuid(),
  lineNo: z.int().positive(),
});
export const cursorOf = (rows: readonly queries.LineRow[], limit: number): string | null => {
  const last = rows[limit - 1];
  return rows.length > limit && last
    ? encodeCursor({ date: last.entry_date, entryId: last.entry_id, lineNo: last.line_no })
    : null;
};

async function matchable(tx: TenantTx, c: repo.Company, accountId: string) {
  const account = await repo.findAccount(tx, c, accountId);
  if (!account.isReconcilable) throw new AppError('accounting.lettering_mismatch');
  return account;
}

export function letteringPartners(deps: ScfDeps, accountId: string, ctx: TenantContext) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    await matchable(tx, c, accountId);
    const rows = await queries.openPartners(tx, c, accountId);
    const names = await present.partnerLookup(
      deps,
      tx,
      rows.map((r) => r.partner_id),
    );
    return {
      items: rows.map((r) => ({
        partner: names(r.partner_id),
        openLines: Number(r.lines),
        balance: r.balance,
        oldest: r.oldest,
      })),
    };
  });
}

export function letteringLines(
  deps: ScfDeps,
  query: z.output<typeof api.lettering.lines.query>,
  ctx: TenantContext,
) {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    await matchable(tx, c, query.accountId);
    const rows = await queries.matchableLines(tx, c, {
      accountId: query.accountId,
      partnerId: query.partnerId ?? null,
      view: query.view,
      after: query.cursor ? decodeCursor(lineCursor, query.cursor) : undefined,
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const names = await present.partnerLookup(
      deps,
      tx,
      page.map((r) => r.partner_id),
    );
    return {
      items: page.map((r) => ({
        ...present.ledgerLine(r, names),
        dueDate: r.due_date,
        groupId: r.group_id,
        partial: r.is_balanced === false,
      })),
      nextCursor: cursorOf(rows, query.limit),
    };
  });
}

interface NewGroup {
  readonly lineIds: readonly string[];
  readonly partnerId: string | null;
  readonly balanced: boolean;
}
/** The company is locked, so two people cannot take the same letters. */
async function createGroups(
  tx: TenantTx,
  c: repo.Company,
  accountId: string,
  groups: readonly NewGroup[],
  by: { readonly now: Date; readonly userId: string | null },
) {
  const last = await tx.lettrageGroup.findMany({
    where: { dossierId: c.dossierId, accountId },
    select: { code: true },
  });
  let code: string | null =
    last
      .map((g) => g.code)
      .sort((a, b) => a.length - b.length || (a < b ? -1 : 1))
      .at(-1) ?? null;
  const created: { id: string; code: string; balanced: boolean }[] = [];
  for (const g of groups) {
    code = nextLetter(code);
    const { id } = await tx.lettrageGroup.create({
      data: {
        ...c,
        accountId,
        partnerId: g.partnerId,
        code,
        letteredAt: by.now,
        letteredById: by.userId,
        isBalanced: g.balanced,
      },
      select: { id: true },
    });
    await tx.lettrageLine.createMany({
      data: g.lineIds.map((entryLineId) => ({ ...c, groupId: id, entryLineId })),
    });
    created.push({ id, code, balanced: g.balanced });
  }
  return created;
}
const company = ({ tenantId, dossierId }: repo.Company): repo.Company => ({ tenantId, dossierId });

export async function letter(
  body: z.output<typeof api.lettering.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const c = company(inDossier(ctx));
  await repo.lockCompany(tx, c);
  const chosen = await queries.linesById(tx, c, [...new Set(body.lineIds)]);
  // A partial match grows: its other lines come along and it gets a new letter.
  const partialGroups = [
    ...new Set(chosen.flatMap((l) => (l.group_id && !l.is_balanced ? [l.group_id] : []))),
  ];
  const others = partialGroups.length ? await queries.linesOfGroups(tx, c, partialGroups) : [];
  const lines = [...new Map([...chosen, ...others].map((l) => [l.id, l])).values()];
  const [first] = lines;
  const sameAccount = lines.every(
    (l) => l.code === first?.code && l.partner_id === first.partner_id && !l.is_balanced,
  );
  if (!first || chosen.length !== new Set(body.lineIds).size || !sameAccount) {
    throw new AppError('accounting.lettering_mismatch');
  }
  const account = repo.found((await repo.accountsByCode(tx, c)).get(first.code));
  await matchable(tx, c, account.id);
  const difference = net(lines);
  if (!difference.isZero() && !body.partial) {
    throw new AppError('accounting.lettering_unbalanced', {
      params: { difference: toAmount(difference) },
    });
  }
  if (partialGroups.length) {
    await tx.lettrageGroup.deleteMany({
      where: { dossierId: c.dossierId, id: { in: partialGroups } },
    });
  }
  const [created] = await createGroups(
    tx,
    c,
    account.id,
    [
      {
        lineIds: lines.map((l) => l.id),
        partnerId: first.partner_id,
        balanced: difference.isZero(),
      },
    ],
    { now: ctx.now, userId: ctx.identity.userId },
  );
  return repo.found(created);
}

const AUTO_LIMIT = 20_000;

export function autoLetter(
  deps: ScfDeps,
  body: z.output<typeof api.lettering.auto.body>,
  ctx: TenantContext,
) {
  const c = company(inDossier(ctx));
  return deps.db.withTenant(ctx, async (tx) => {
    await matchable(tx, c, body.accountId);
    await repo.lockCompany(tx, c);
    const rows = await queries.matchableLines(tx, c, {
      accountId: body.accountId,
      partnerId: body.partnerId,
      view: 'open',
      limit: AUTO_LIMIT,
    });
    // A partial match was a decision: only a person changes it.
    const free = rows.filter((l) => !l.group_id);
    const groups = group(free, (l) => l.partner_id ?? '').flatMap(([partnerId, lines]) =>
      autoMatches(lines).map((lineIds) => ({
        lineIds,
        partnerId: partnerId || null,
        balanced: true,
      })),
    );
    await createGroups(tx, c, body.accountId, groups, {
      now: ctx.now,
      userId: ctx.identity.userId,
    });
    return { groups: groups.length, lines: groups.flatMap((g) => g.lineIds).length };
  });
}

export function unletter(deps: ScfDeps, id: string, ctx: TenantContext): Promise<null> {
  const c = inDossier(ctx);
  return deps.db.withTenant(ctx, async (tx) => {
    const { count } = await tx.lettrageGroup.deleteMany({ where: { id, dossierId: c.dossierId } });
    repo.found(count || null);
    return null;
  });
}
