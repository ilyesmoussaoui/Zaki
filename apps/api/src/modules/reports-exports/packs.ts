import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../platform/kernel/index.js';
import { buildPack } from './pack/build.js';
import type { Deps } from './ports.js';

type Pack = z.input<typeof api.auditPack>;
const parts = {
  requestedBy: { select: { fullName: true } },
  file: { select: { originalName: true, sizeBytes: true, sha256: true } },
} satisfies Prisma.AuditExportInclude;
type Row = Prisma.AuditExportGetPayload<{ include: typeof parts }>;

const day = (date: Date) => date.toISOString().slice(0, 10);
const DAY = 86_400_000;
/** A year at a time: a longer one would not open on an ordinary computer. */
const LONGEST = 366;
/** Accounts are kept ten years, tax data six. fiscal-dz.md, section 11.2. */
const KEPT_YEARS = 10;
const STALE = 30 * 60 * 1000;

const present = (row: Row): Pack => ({
  id: row.id,
  periodStart: day(row.periodStart),
  periodEnd: day(row.periodEnd),
  status: row.status,
  requestedAt: row.createdAt.toISOString(),
  requestedBy: row.requestedBy?.fullName ?? null,
  completedAt: row.completedAt?.toISOString() ?? null,
  recordsCount: row.recordsCount,
  manifestSha256: row.manifestHash,
  retainUntil: day(row.retainUntil),
  file: row.file && {
    name: row.file.originalName,
    sizeBytes: Number(row.file.sizeBytes),
    sha256: row.file.sha256,
  },
});

async function find(tx: TenantTx, ctx: TenantContext, id: string): Promise<Row> {
  const { dossierId } = inDossier(ctx);
  const row = await tx.auditExport.findFirst({ where: { id, dossierId }, include: parts });
  if (!row) throw new AppError('resource.not_found');
  return row;
}

export const readPack = (deps: Deps, ctx: TenantContext, id: string): Promise<Pack> =>
  deps.db.withTenant(ctx, async (tx) => present(await find(tx, ctx, id)));

export const readPackFile = (deps: Deps, ctx: TenantContext, id: string) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { fileId, status } = await find(tx, ctx, id);
    if (status !== 'READY' || !fileId) throw new AppError('resource.not_found');
    return deps.files.read(tx, ctx.tenantId, fileId);
  });

export const listPacks = (
  deps: Deps,
  ctx: TenantContext,
  query: { readonly cursor?: string | undefined; readonly limit: number },
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { dossierId } = inDossier(ctx);
    const before = query.cursor ? decodeCursor(z.uuid(), query.cursor) : null;
    const rows = await tx.auditExport.findMany({
      where: { dossierId, ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      include: parts,
    });
    const items = rows.slice(0, query.limit).map(present);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > query.limit && last ? encodeCursor(last.id) : null };
  });

export async function requestPack(
  ctx: TenantContext,
  tx: TenantTx,
  period: { readonly periodStart: string; readonly periodEnd: string },
): Promise<Pack> {
  const { tenantId, dossierId } = inDossier(ctx);
  const [start, end] = [new Date(period.periodStart), new Date(period.periodEnd)];
  const refuse = (path: string, code: string) =>
    new AppError('request.invalid', { fields: [{ path, code }] });
  if (period.periodEnd > ctx.fiscalDate) throw refuse('periodEnd', 'in_future');
  if ((end.getTime() - start.getTime()) / DAY >= LONGEST) {
    throw refuse('periodEnd', 'period_too_long');
  }
  const waiting = await tx.auditExport.findFirst({
    where: {
      dossierId,
      periodStart: start,
      periodEnd: end,
      status: { in: ['QUEUED', 'RUNNING'] },
    },
    include: parts,
  });
  if (waiting) return present(waiting);
  const row = await tx.auditExport.create({
    data: {
      tenantId,
      dossierId,
      periodStart: start,
      periodEnd: end,
      retainUntil: new Date(Date.UTC(end.getUTCFullYear() + KEPT_YEARS, 11, 31)),
      requestedById: ctx.identity.userId,
      createdAt: ctx.now,
    },
    include: parts,
  });
  await recordAudit(tx, ctx, {
    action: 'audit.pack.requested',
    entityType: 'audit_export',
    entityId: row.id,
    after: { ...period },
  });
  return present(row);
}

/** Takes the oldest pack that waits, or one whose worker died. That happens once per pack. */
async function claim(deps: Deps, tenantId: string, now: Date) {
  return deps.db.withTenant({ tenantId }, async (tx) => {
    const stale = {
      status: 'RUNNING' as const,
      updatedAt: { lt: new Date(now.getTime() - STALE) },
    };
    await tx.auditExport.updateMany({
      where: { ...stale, error: { not: null } },
      data: { status: 'FAILED', completedAt: now },
    });
    const row = await tx.auditExport.findFirst({
      where: { OR: [{ status: 'QUEUED' }, stale] },
      orderBy: { id: 'asc' },
    });
    if (!row) return null;
    const { count } = await tx.auditExport.updateMany({
      where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
      data: {
        status: 'RUNNING',
        updatedAt: now,
        error: row.status === 'RUNNING' ? 'The first attempt was interrupted' : null,
      },
    });
    return count === 1 ? row : null;
  });
}

/** Builds every waiting pack of a customer. A failure is stored, for the person who asked. */
async function buildWaiting(deps: Deps, tenantId: string, now: Date): Promise<void> {
  for (;;) {
    const row = await claim(deps, tenantId, now);
    if (!row) return;
    const { id, dossierId, requestedById } = row;
    try {
      const pack = await buildPack(deps, {
        tenantId,
        dossierId,
        start: day(row.periodStart),
        end: day(row.periodEnd),
        now,
        userId: requestedById,
      });
      const { name, bytes } = pack;
      const staged = await deps.files.stage({
        tenantId,
        now,
        name,
        mimeType: 'application/zip',
        bytes,
      });
      await deps.db.withTenant({ tenantId }, async (tx) => {
        await tx.auditExport.updateMany({
          where: { id },
          data: {
            status: 'READY',
            fileId: await deps.files.register(tx, staged, requestedById),
            manifestHash: pack.manifestSha256,
            recordsCount: pack.recordsCount,
            completedAt: now,
            error: null,
          },
        });
      });
    } catch (error) {
      await deps.db.withTenant({ tenantId }, (tx) =>
        tx.auditExport.updateMany({
          where: { id },
          data: {
            status: 'FAILED',
            completedAt: now,
            error: (error instanceof Error ? error.message : String(error)).slice(0, 2000),
          },
        }),
      );
      // The job runner writes it to the log.
      throw error;
    }
  }
}

export async function buildWaitingPacks(deps: Deps, now: Date): Promise<void> {
  const tenants = await deps.db.tenantsWithQueuedPacks();
  const failures: unknown[] = [];
  for (const tenantId of tenants) {
    try {
      await buildWaiting(deps, tenantId, now);
    } catch (error) {
      // One customer's failure must not keep the others waiting.
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, 'Some audit packs failed');
}
