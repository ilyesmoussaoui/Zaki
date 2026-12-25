import type { api } from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { invalidField, invalidState, onConstraint } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import {
  getAccount,
  isCashbox,
  positionOf,
  presentAccount,
  type AccountRow,
} from '../repository/accounts.js';
import { newId } from '../repository/convert.js';
import { recordMovement } from './record-movement.js';

type Create = z.output<typeof api.treasuryAccounts.create.body>;
type Update = z.output<typeof api.treasuryAccounts.update.body>;
type Listing = z.output<typeof api.treasuryAccounts.list.query>;

const present = async (tx: TenantTx, row: AccountRow, today: string) =>
  presentAccount(row, await positionOf(tx, row), today);

export async function listAccounts(tx: TenantTx, request: TenantContext, query: Listing) {
  const ctx = inDossier(request);
  const rows = await tx.treasuryAccount.findMany({
    where: {
      dossierId: ctx.dossierId,
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.archived === undefined
        ? {}
        : { archivedAt: query.archived ? { not: null } : null }),
    },
    orderBy: [{ kind: 'asc' }, { code: 'asc' }],
  });
  const items = [];
  for (const row of rows) items.push(await present(tx, row, ctx.fiscalDate));
  return { items };
}

export async function readAccount(tx: TenantTx, request: TenantContext, id: string) {
  const ctx = inDossier(request);
  return present(tx, await getAccount(tx, ctx, id), ctx.fiscalDate);
}

/** A cashbox has no bank details and cannot hold less than nothing. */
function refuseBankFields(kind: string, body: Partial<Create>): void {
  if (!isCashbox({ kind })) return;
  if (body.allowNegative) throw invalidField('allowNegative', 'bank_only');
  for (const field of ['bankName', 'agency', 'rib', 'iban'] as const) {
    if (body[field]) throw invalidField(field, 'bank_only');
  }
}

const failures = {
  duplicate: new AppError('resource.already_exists'),
  reference: invalidField('establishmentId', 'unknown'),
};
const snapshot = (row: AccountRow): Prisma.InputJsonObject => ({
  code: row.code,
  name: row.name,
  kind: row.kind,
  rib: row.rib,
  allowNegative: row.allowNegative,
  responsibleId: row.responsibleId,
});

export async function createAccount(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  body: Create,
) {
  const ctx = inDossier(request);
  const { openingBalance, ...details } = body;
  refuseBankFields(body.kind, body);
  const isBank = !isCashbox(body);
  const opening = D(openingBalance ?? '0');
  const allowNegative = isBank && (body.allowNegative ?? true);
  if (opening.lt(0) && !allowNegative) throw invalidField('openingBalance', 'negative');
  const v = await deps.auditIsca.begin(tx, ctx);
  const row = await onConstraint(
    tx.treasuryAccount.create({
      data: {
        ...withoutUndefined(details),
        id: await newId(tx),
        tenantId: ctx.tenantId,
        dossierId: ctx.dossierId,
        code: body.code,
        name: body.name,
        kind: body.kind,
        currencyCode: 'DZD',
        allowNegative,
        createdAt: ctx.now,
      },
    }),
    failures,
  );
  if (!opening.isZero()) {
    await recordMovement(deps, tx, v, {
      account: row,
      kind: 'OPENING',
      direction: opening.lt(0) ? 'OUT' : 'IN',
      mode: isBank ? 'BANK_TRANSFER' : 'CASH',
      amount: opening.abs(),
      label: "Solde d'ouverture",
    });
  }
  await recordAudit(tx, request, {
    action: 'treasury.account.created',
    entityType: 'treasury_account',
    entityId: row.id,
    after: { ...snapshot(row), openingBalance: openingBalance ?? '0' },
  });
  return present(tx, row, ctx.fiscalDate);
}

/** Prisma tells "leave it" from "clear it" by a missing key. */
const withoutUndefined = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };

async function change(
  tx: TenantTx,
  account: AccountRow,
  version: number,
  data: Prisma.TreasuryAccountUncheckedUpdateManyInput,
): Promise<AccountRow> {
  const { count } = await onConstraint(
    tx.treasuryAccount.updateMany({
      where: { id: account.id, dossierId: account.dossierId, version },
      data: { ...data, version: { increment: 1 } },
    }),
    failures,
  );
  if (count !== 1) throw new AppError('resource.version_conflict');
  return getAccount(tx, account, account.id);
}

export async function updateAccount(
  tx: TenantTx,
  request: TenantContext,
  id: string,
  { version, ...body }: Update,
) {
  const ctx = inDossier(request);
  const before = await getAccount(tx, ctx, id);
  if (before.archivedAt) throw invalidState('ARCHIVED');
  refuseBankFields(before.kind, { ...body, name: body.name ?? before.name });
  const row = await change(tx, before, version, withoutUndefined(body));
  await recordAudit(tx, request, {
    action: 'treasury.account.updated',
    entityType: 'treasury_account',
    entityId: id,
    before: snapshot(before),
    after: snapshot(row),
  });
  return present(tx, row, ctx.fiscalDate);
}

export async function archiveAccount(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  version: number,
) {
  const ctx = inDossier(request);
  // Nobody can bring money in while the balance is being checked.
  await deps.auditIsca.begin(tx, ctx);
  const before = await getAccount(tx, ctx, id);
  if (before.archivedAt) throw invalidState('ARCHIVED');
  const position = await positionOf(tx, before);
  if (!position.balance.isZero() || position.oldestOpenDay) throw invalidState('NOT_EMPTY');
  const row = await change(tx, before, version, { archivedAt: ctx.now });
  await recordAudit(tx, request, {
    action: 'treasury.account.archived',
    entityType: 'treasury_account',
    entityId: id,
  });
  return present(tx, row, ctx.fiscalDate);
}
