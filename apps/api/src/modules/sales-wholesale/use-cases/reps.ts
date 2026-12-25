import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { Prisma, recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { invalidField } from '../domain/errors.js';

type Bodies = typeof api.salesReps;
type View = z.input<typeof api.salesRep>;

const parts = { user: { select: { id: true, fullName: true } } } as const;
type Row = Prisma.SalesRepGetPayload<{ include: typeof parts }>;

const present = (row: Row): View => ({
  id: row.id,
  code: row.code,
  fullName: row.fullName,
  isDriver: row.isDriver,
  user: row.user,
  employeeId: row.employeeId,
  phone: row.phone,
  idCardNumber: row.idCardNumber,
  archived: row.archivedAt !== null,
  version: row.version,
});

/** The journal keeps who changed what, without the number of an identity card. */
const auditable = (row: Row): Prisma.InputJsonValue => ({
  code: row.code,
  fullName: row.fullName,
  isDriver: row.isDriver,
  userId: row.userId,
  employeeId: row.employeeId,
  archived: row.archivedAt !== null,
});

/** The database knows which user or employee does not exist, and whether a code is taken. */
async function saved<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
    if (error.code === 'P2002') throw new AppError('resource.already_exists');
    if (error.code === 'P2003') {
      const about = JSON.stringify(error.meta ?? {});
      throw invalidField(about.includes('employee') ? 'employeeId' : 'userId', 'unknown');
    }
    throw error;
  }
}

/** A tour is done on a phone, so its driver signs in. */
function requireAccount(rep: { readonly isDriver: boolean; readonly userId: string | null }) {
  if (rep.isDriver && rep.userId === null) throw invalidField('userId', 'required_for_driver');
}

const position = z.tuple([z.string(), z.uuid()]);

export async function listReps(
  tx: TenantTx,
  ctx: TenantContext,
  query: z.output<Bodies['list']['query']>,
) {
  const { dossierId } = inDossier(ctx);
  const after = query.cursor === undefined ? null : decodeCursor(position, query.cursor);
  const conditions: Prisma.SalesRepWhereInput[] = [];
  if (query.q) {
    const contains = { contains: query.q, mode: 'insensitive' } as const;
    conditions.push({ OR: [{ code: contains }, { fullName: contains }] });
  }
  if (after) {
    const [name, id] = after;
    conditions.push({ OR: [{ fullName: { gt: name } }, { fullName: name, id: { gt: id } }] });
  }
  const rows = await tx.salesRep.findMany({
    where: {
      dossierId,
      ...(query.archived ? {} : { archivedAt: null }),
      ...(query.drivers === undefined ? {} : { isDriver: query.drivers }),
      AND: conditions,
    },
    include: parts,
    orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
  });
  const items = rows.slice(0, query.limit);
  const last = items.at(-1);
  const more = rows.length > query.limit && last;
  return {
    items: items.map(present),
    nextCursor: more ? encodeCursor([last.fullName, last.id]) : null,
  };
}

async function find(tx: TenantTx, dossierId: string, id: string): Promise<Row> {
  const row = await tx.salesRep.findFirst({ where: { id, dossierId }, include: parts });
  if (!row) throw new AppError('resource.not_found');
  return row;
}
export const readRep = async (tx: TenantTx, ctx: TenantContext, id: string): Promise<View> =>
  present(await find(tx, inDossier(ctx).dossierId, id));

export async function createRep(
  tx: TenantTx,
  ctx: TenantContext,
  body: z.output<Bodies['create']['body']>,
): Promise<View> {
  const { tenantId, dossierId } = inDossier(ctx);
  const userId = body.userId ?? null;
  requireAccount({ isDriver: body.isDriver, userId });
  const row = await saved(
    tx.salesRep.create({
      data: {
        tenantId,
        dossierId,
        code: body.code,
        fullName: body.fullName,
        isDriver: body.isDriver,
        userId,
        employeeId: body.employeeId ?? null,
        phone: body.phone ?? null,
        idCardNumber: body.idCardNumber ?? null,
      },
      include: parts,
    }),
  );
  await recordAudit(tx, ctx, {
    action: 'sales.rep.created',
    entityType: 'sales_rep',
    entityId: row.id,
    after: auditable(row),
  });
  return present(row);
}

export async function updateRep(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  { version, archived, ...changes }: z.output<Bodies['update']['body']>,
): Promise<View> {
  const { dossierId } = inDossier(ctx);
  const before = await find(tx, dossierId, id);
  requireAccount({
    isDriver: changes.isDriver ?? before.isDriver,
    userId: changes.userId === undefined ? before.userId : changes.userId,
  });
  const given = Object.fromEntries(
    Object.entries(changes).filter(([, value]) => value !== undefined),
  );
  const { count } = await saved(
    tx.salesRep.updateMany({
      where: { id, dossierId, version },
      data: {
        ...given,
        ...(archived === undefined
          ? {}
          : { archivedAt: archived ? (before.archivedAt ?? ctx.now) : null }),
        version: { increment: 1 },
      },
    }),
  );
  if (count !== 1) throw new AppError('resource.version_conflict');
  const row = await find(tx, dossierId, id);
  await recordAudit(tx, ctx, {
    action: 'sales.rep.updated',
    entityType: 'sales_rep',
    entityId: id,
    before: auditable(before),
    after: auditable(row),
  });
  return present(row);
}
