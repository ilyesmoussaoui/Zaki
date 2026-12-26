import type { api, BodyOf } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { issueScopedToken } from '../../auth-rbac/index.js';
import { given, invalidField, onConstraint } from '../../catalog-colisage/index.js';
import { INVITATION_MS, INVITATION_PREFIX } from '../domain/access.js';
import type { OrderPortalDeps } from '../ports.js';
import { endSessions, findPerson, listPeople, type PersonRow } from '../repository.js';

type Person = z.input<typeof api.portalPeople.update.response>;
const cursorShape = z.tuple([z.string(), z.uuid()]);

const loginTaken = { duplicate: () => new AppError('portal.login_taken') };

function stateOf(row: PersonRow, now: Date): Person['state'] {
  if (!row.isActive) return 'DISABLED';
  if (row.passwordHash !== null) return 'ACTIVE';
  const [invitation] = row.portalInvitations;
  return invitation && invitation.expiresAt > now ? 'INVITED' : 'EXPIRED';
}

async function present(
  deps: OrderPortalDeps,
  tx: TenantTx,
  rows: readonly PersonRow[],
  now: Date,
): Promise<Person[]> {
  const clients = new Map(
    (
      await deps.partners.summaries(
        tx,
        rows.map((row) => row.partnerId),
      )
    ).map((client) => [client.id, client]),
  );
  return rows.map((row) => {
    const client = clients.get(row.partnerId);
    if (!client) throw new Error(`Person ${row.id} orders for an unknown client`);
    return {
      id: row.id,
      clientId: client.id,
      clientCode: client.code,
      clientName: client.name,
      clientNameAr: client.nameAr,
      fullName: row.fullName,
      phone: row.phone,
      email: row.email,
      seesAccount: row.seesAccount,
      state: stateOf(row, now),
      lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
      version: row.version,
    };
  });
}

async function requirePerson(tx: TenantTx, dossierId: string, id: string): Promise<PersonRow> {
  const row = await findPerson(tx, dossierId, id);
  if (!row) throw new AppError('resource.not_found');
  return row;
}

async function read(deps: OrderPortalDeps, tx: TenantTx, ctx: TenantContext, id: string) {
  const { dossierId } = inDossier(ctx);
  const [person] = await present(deps, tx, [await requirePerson(tx, dossierId, id)], ctx.now);
  if (!person) throw new Error('One person was read');
  return person;
}

const cancelInvitations = (tx: TenantTx, portalUserId: string, now: Date) =>
  tx.portalInvitation.updateMany({
    where: { portalUserId, usedAt: null, cancelledAt: null },
    data: { cancelledAt: now },
  });

/** A new link. It is answered once: only its hash is kept, and earlier links stop working. */
async function inviteAgain(deps: OrderPortalDeps, tx: TenantTx, ctx: TenantContext, id: string) {
  const { token, hash } = issueScopedToken(INVITATION_PREFIX, ctx.tenantId);
  const expiresAt = new Date(ctx.now.getTime() + INVITATION_MS);
  await cancelInvitations(tx, id, ctx.now);
  await tx.portalInvitation.create({
    data: {
      tenantId: ctx.tenantId,
      portalUserId: id,
      tokenHash: hash,
      expiresAt,
      createdById: ctx.identity.userId,
      createdAt: ctx.now,
    },
  });
  await recordAudit(tx, ctx, {
    action: 'portal.person.invited',
    entityType: 'portal_user',
    entityId: id,
  });
  return {
    person: await read(deps, tx, ctx, id),
    // After the `#`, so that no server and no log ever sees it.
    link: new URL(`/portail/invitation#${token}`, deps.publicUrl).href,
    expiresAt: expiresAt.toISOString(),
  };
}

export const list = (
  deps: OrderPortalDeps,
  query: z.output<typeof api.portalPeople.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { cursor, limit, q, clientId } = query;
    const rows = await listPeople(tx, inDossier(ctx).dossierId, {
      q,
      clientId,
      clientIds: q ? await deps.partners.search(tx, q, 200) : [],
      after: cursor === undefined ? undefined : decodeCursor(cursorShape, cursor),
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: await present(deps, tx, page, ctx.now),
      nextCursor: last && rows.length > limit ? encodeCursor([last.fullName, last.id]) : null,
    };
  });

export const create = (
  deps: OrderPortalDeps,
  { clientId, ...facts }: BodyOf<typeof api.portalPeople.create>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const d = inDossier(ctx);
    const client = await deps.desk.client(tx, d, clientId);
    if (!client) throw invalidField('clientId', 'unknown');
    if (client.isArchived) throw invalidField('clientId', 'archived');
    const { id } = await onConstraint(
      tx.portalUser.create({
        data: {
          tenantId: d.tenantId,
          dossierId: d.dossierId,
          partnerId: clientId,
          ...facts,
          createdAt: ctx.now,
        },
      }),
      loginTaken,
    );
    return inviteAgain(deps, tx, ctx, id);
  });

export const update = (
  deps: OrderPortalDeps,
  id: string,
  { version, ...changes }: BodyOf<typeof api.portalPeople.update>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { dossierId } = inDossier(ctx);
    const before = await requirePerson(tx, dossierId, id);
    const { phone = before.phone, email = before.email } = changes;
    if (phone === null && email === null) throw invalidField('phone', 'required');
    const { count } = await onConstraint(
      tx.portalUser.updateMany({
        where: { id, dossierId, version },
        data: { ...given(changes), version: { increment: 1 } },
      }),
      loginTaken,
    );
    if (count === 0) throw new AppError('resource.version_conflict');
    if (changes.isActive === false) {
      await endSessions(tx, id, ctx.now);
      await cancelInvitations(tx, id, ctx.now);
    }
    const written = given(changes);
    const previous = Object.fromEntries(
      Object.entries({
        fullName: before.fullName,
        phone: before.phone,
        email: before.email,
        seesAccount: before.seesAccount,
        isActive: before.isActive,
      }).filter(([key]) => key in written),
    );
    await recordAudit(tx, ctx, {
      action: 'portal.person.updated',
      entityType: 'portal_user',
      entityId: id,
      before: previous,
      after: written,
    });
    return read(deps, tx, ctx, id);
  });

export const invite = (deps: OrderPortalDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const row = await requirePerson(tx, inDossier(ctx).dossierId, id);
    if (!row.isActive)
      throw new AppError('resource.invalid_state', { params: { state: 'DISABLED' } });
    return inviteAgain(deps, tx, ctx, id);
  });
