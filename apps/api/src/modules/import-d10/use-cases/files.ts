import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  dateColumn,
  dateOrNull,
  given,
  invalidField,
  onConstraint,
  pageOf,
} from '../../catalog-colisage/index.js';
import { matching } from '../../partners/index.js';
import { statusOf } from '../domain/landed-cost.js';
import type { ImportDeps } from '../ports.js';
import * as repo from '../repository.js';
import { costOf, gapsOf, summary, view } from './view.js';

type Header = z.output<typeof api.importFiles.create.body>;
type Status = repo.FileRow['status'];

/** Goods and prices may still change. */
export const BEFORE_RECEPTION: readonly Status[] = ['OPEN', 'IN_TRANSIT', 'CUSTOMS'];
/** Charges may still arrive. */
export const IN_WORK: readonly Status[] = [...BEFORE_RECEPTION, 'RECEIVED', 'COSTED'];

/**
 * One change to one file: holds it, checks that the user saw its last version and that its state
 * allows the change, then answers with the file computed again.
 */
export async function change(
  deps: ImportDeps,
  tx: TenantTx,
  at: DossierContext,
  target: { readonly id: string; readonly version: number; readonly while: readonly Status[] },
  work: (file: repo.FileRow) => Promise<Parameters<typeof repo.setStatus>[2] | undefined>,
) {
  const file = await repo.lockFile(tx, at, target.id, target.version);
  if (!target.while.includes(file.status)) {
    throw new AppError('imports.file_locked', { params: { status: file.status } });
  }
  const more = await work(file);
  await repo.setStatus(tx, file.id, more ?? {});
  return view(deps, tx, at, file.id);
}

// Reading ------------------------------------------------------------------------------

export const getFile = (deps: ImportDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => view(deps, tx, inDossier(ctx), id));

export const listFiles = (
  deps: ImportDeps,
  query: z.output<typeof api.importFiles.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const contains = { contains: query.q ?? '', mode: 'insensitive' as const };
    const states: Record<typeof query.state, Prisma.ImportFileWhereInput> = {
      ACTIVE: { status: { in: [...IN_WORK] } },
      CLOSED: { status: 'CLOSED' },
      CANCELLED: { status: 'CANCELLED' },
      ALL: {},
    };
    const rows = await repo.listFiles(
      tx,
      {
        dossierId: inDossier(ctx).dossierId,
        ...states[query.state],
        ...(query.supplierId ? { partnerId: query.supplierId } : {}),
        ...(query.q
          ? {
              OR: [
                { number: contains },
                { d10Number: contains },
                { billOfLading: contains },
                { importInvoices: { some: { number: contains } } },
                { partner: matching(query.q) },
              ],
            }
          : {}),
        ...(query.cursor === undefined ? {} : { id: { lt: decodeCursor(z.uuid(), query.cursor) } }),
      },
      query.limit + 1,
    );
    return pageOf(rows, query.limit, summary, (row) => encodeCursor(row.id));
  });

// Header -------------------------------------------------------------------------------

type Dates = 'shippedOn' | 'arrivedOn' | 'clearedOn' | 'd10Date';
const DATES: readonly Dates[] = ['shippedOn', 'arrivedOn', 'clearedOn', 'd10Date'];

/** `before`: the file as it is, or null for a new one. */
async function checked(
  tx: TenantTx,
  at: DossierContext,
  input: { readonly [K in keyof Header]?: Header[K] | undefined },
  before: repo.FileRow | null,
) {
  if (input.supplierId && input.supplierId !== before?.partnerId) {
    if (!(await repo.isOwnSupplier(tx, input.supplierId))) {
      throw invalidField('supplierId', 'unknown');
    }
  }
  if (input.warehouseId && input.warehouseId !== before?.warehouseId) {
    if (!(await repo.isOpenWarehouse(tx, at, input.warehouseId))) {
      throw invalidField('warehouseId', 'unknown');
    }
  }
  const dayOf = (field: Dates) => {
    const typed = input[field];
    return typed === undefined ? dateOrNull(before?.[field] ?? null) : typed;
  };
  for (const field of DATES) {
    const day = dayOf(field);
    if (day && day > at.fiscalDate) throw invalidField(field, 'in_the_future');
  }
  const [shipped, arrived] = [dayOf('shippedOn'), dayOf('arrivedOn')];
  if (shipped && arrived && arrived < shipped) throw invalidField('arrivedOn', 'before_shipping');

  const { supplierId, containerNumbers, shippedOn, arrivedOn, clearedOn, d10Date, ...plain } =
    input;
  const column = (day: string | null | undefined) => (day ? dateColumn(day) : day);
  return {
    ...plain,
    partnerId: supplierId,
    containerNumbers: containerNumbers && [...new Set(containerNumbers)],
    shippedOn: column(shippedOn),
    arrivedOn: column(arrivedOn),
    clearedOn: column(clearedOn),
    d10Date: column(d10Date),
    dates: {
      shippedOn: shipped ? dateColumn(shipped) : null,
      arrivedOn: arrived ? dateColumn(arrived) : null,
    },
  };
}
const badCurrency = { reference: () => invalidField('currencyCode', 'unknown') };

const rememberCustomsRate = async (
  tx: TenantTx,
  at: DossierContext,
  file: { currencyCode: string; customsRate?: string | null | undefined; d10Date: string | null },
) => {
  if (!file.customsRate) return;
  await repo.rememberRate(tx, at, {
    currencyCode: file.currencyCode,
    date: file.d10Date ?? at.fiscalDate,
    rate: file.customsRate,
    source: 'CUSTOMS',
  });
};

export async function createFile(deps: ImportDeps, body: Header, ctx: TenantContext, tx: TenantTx) {
  const at = inDossier(ctx);
  const { dates, partnerId = body.supplierId, ...values } = await checked(tx, at, body, null);
  const { id } = await onConstraint(
    tx.importFile.create({
      data: {
        ...given(values),
        incoterm: body.incoterm,
        currencyCode: body.currencyCode,
        partnerId,
        warehouseId: body.warehouseId ?? (await deps.inventory.defaultWarehouse(tx, at)),
        tenantId: at.tenantId,
        dossierId: at.dossierId,
        number: await repo.nextNumber(tx, at),
        status: statusOf(dates),
        createdAt: at.now,
      },
      select: { id: true },
    }),
    badCurrency,
  );
  await rememberCustomsRate(tx, at, { ...body, d10Date: body.d10Date ?? null });
  await recordAudit(tx, ctx, {
    action: 'imports.file.created',
    entityType: 'import_file',
    entityId: id,
  });
  return view(deps, tx, at, id);
}

/** What the reception has already used. */
const FIXED = ['supplierId', 'currencyCode', 'warehouseId'] as const;

export const updateFile = (
  deps: ImportDeps,
  id: string,
  { version, ...input }: z.output<typeof api.importFiles.update.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const at = inDossier(ctx);
    return change(deps, tx, at, { id, version, while: IN_WORK }, async (file) => {
      const isBefore = BEFORE_RECEPTION.includes(file.status);
      const current = {
        supplierId: file.partnerId,
        currencyCode: file.currencyCode,
        warehouseId: file.warehouseId,
      };
      const moved = FIXED.filter(
        (field) => input[field] !== undefined && input[field] !== current[field],
      );
      const [first] = moved;
      if (first && !isBefore) throw invalidField(first, 'fixed_by_reception');
      if (moved.includes('currencyCode') && file.importInvoices.length > 0) {
        throw invalidField('currencyCode', 'has_invoices');
      }
      const { dates, warehouseId, ...values } = await checked(tx, at, input, file);
      await rememberCustomsRate(tx, at, {
        currencyCode: input.currencyCode ?? file.currencyCode,
        customsRate: input.customsRate,
        d10Date: input.d10Date ?? dateOrNull(file.d10Date),
      });
      await onConstraint(
        tx.importFile.updateMany({
          where: { id },
          data: given({
            ...values,
            // Goods always arrive somewhere: without a choice the place stays as it was.
            warehouseId: warehouseId ?? undefined,
          }),
        }),
        badCurrency,
      );
      return isBefore ? { status: statusOf(dates) } : undefined;
    });
  });

// End ----------------------------------------------------------------------------------

export const cancelFile = (
  deps: ImportDeps,
  id: string,
  { version, reason }: { version: number; reason: string },
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, (tx) =>
    change(
      deps,
      tx,
      inDossier(ctx),
      { id, version, while: BEFORE_RECEPTION },
      async ({ importChargeDocuments }) => {
        if (importChargeDocuments.some((document) => document.status === 'POSTED')) {
          throw new AppError('imports.has_posted_charges');
        }
        await recordAudit(tx, ctx, {
          action: 'imports.file.cancelled',
          entityType: 'import_file',
          entityId: id,
          reason,
        });
        return { status: 'CANCELLED', closedAt: ctx.now };
      },
    ),
  );

/** Nothing more is expected: every paper is posted, and stock holds the whole cost. */
export const closeFile = (
  deps: ImportDeps,
  id: string,
  { version }: { version: number },
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, (tx) =>
    change(
      deps,
      tx,
      inDossier(ctx),
      { id, version, while: ['RECEIVED', 'COSTED'] },
      async (file) => {
        const count = file.importChargeDocuments.filter((d) => d.status === 'ESTIMATE').length;
        if (count > 0) throw new AppError('imports.estimates_left', { params: { count } });
        const cost = costOf(file);
        if (cost.missing.length > 0 || gapsOf(file, cost).length > 0) {
          throw new AppError('imports.cost_not_carried');
        }
        await recordAudit(tx, ctx, {
          action: 'imports.file.closed',
          entityType: 'import_file',
          entityId: id,
        });
        return { status: 'CLOSED', closedAt: ctx.now };
      },
    ),
  );

export const reopenFile = (
  deps: ImportDeps,
  id: string,
  { version, reason }: { version: number; reason: string },
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, (tx) =>
    change(deps, tx, inDossier(ctx), { id, version, while: ['CLOSED'] }, async () => {
      await recordAudit(tx, ctx, {
        action: 'imports.file.reopened',
        entityType: 'import_file',
        entityId: id,
        reason,
      });
      return { status: 'COSTED', closedAt: null };
    }),
  );
