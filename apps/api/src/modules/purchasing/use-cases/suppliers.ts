import type { api } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import {
  decodeCursor,
  encodeCursor,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { D, dateOrNull, given, notFound, pageOf, text4 } from '../../catalog-colisage/index.js';
import { matching } from '../../partners/index.js';
import type { PurchasingDeps } from '../ports.js';

type View = z.input<typeof api.supplier>;
type Create = z.output<typeof api.suppliers.create.body>;
type Update = z.output<typeof api.suppliers.update.body>;

const inCompany = (dossierId: string) =>
  ({
    wilaya: { select: { code: true } },
    supplierAccounts: { where: { dossierId } },
    partnerBalances: { where: { dossierId, side: 'SUPPLIER' } },
  }) satisfies Prisma.PartnerInclude;
type Row = Prisma.PartnerGetPayload<{ include: ReturnType<typeof inCompany> }>;

/** Without these the tax office refuses the deduction (fiscal-dz.md, section 5.5). */
export const missingForTva = (row: { nif: string | null; address: string | null }) =>
  (['nif', 'address'] as const).filter((field) => !row[field]?.trim());

/** Suppliers belong to the whole group. A company that never set terms has the plain ones. */
const present = (row: Row): View => {
  const [terms] = row.supplierAccounts;
  const [money] = row.partnerBalances;
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    legalName: row.legalName,
    legalNameAr: row.legalNameAr,
    tradeName: row.tradeName,
    legalForm: row.legalForm,
    rc: row.rc,
    nif: row.nif,
    nis: row.nis,
    ai: row.ai,
    address: row.address,
    wilayaCode: row.wilaya?.code ?? null,
    phone: row.phone,
    email: row.email,
    notes: row.notes,
    isAlsoClient: row.isCustomer,
    isArchived: row.archivedAt !== null,
    currencyCode: terms?.currencyCode ?? 'DZD',
    paymentTermDays: terms?.paymentTermDays ?? 0,
    leadTimeDays: terms?.leadTimeDays ?? null,
    isBlocked: terms?.isBlocked ?? false,
    balance: money?.balance.toFixed(4) ?? '0.0000',
    missingForTva: missingForTva(row),
    version: row.version,
  };
};

export async function readSupplier(tx: TenantTx, dossierId: string, id: string): Promise<View> {
  const row = await tx.partner.findFirst({
    where: { id, isSupplier: true },
    include: inCompany(dossierId),
  });
  if (!row) throw notFound();
  return present(row);
}

export const getSupplier = (deps: PurchasingDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => readSupplier(tx, inDossier(ctx).dossierId, id));

export const listSuppliers = (
  deps: PurchasingDeps,
  query: z.output<typeof api.suppliers.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const cursor = z.tuple([z.string(), z.uuid()]);
    const after = query.cursor === undefined ? null : decodeCursor(cursor, query.cursor);
    const rows = await tx.partner.findMany({
      where: {
        isSupplier: true,
        archivedAt: query.archived === 'true' ? { not: null } : null,
        AND: [
          query.q ? matching(query.q) : {},
          after
            ? {
                OR: [
                  { legalName: { gt: after[0] } },
                  { legalName: after[0], id: { gt: after[1] } },
                ],
              }
            : {},
        ],
      },
      include: inCompany(inDossier(ctx).dossierId),
      orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    return pageOf(rows, query.limit, present, (row) => encodeCursor([row.legalName, row.id]));
  });

async function saveTerms(
  tx: TenantTx,
  at: DossierContext,
  partnerId: string,
  input: Pick<Update, 'paymentTermDays' | 'leadTimeDays' | 'isBlocked'>,
): Promise<void> {
  const key = { dossierId: at.dossierId, partnerId };
  await tx.supplierAccount.createMany({
    data: [{ ...key, tenantId: at.tenantId, currencyCode: 'DZD' }],
    skipDuplicates: true,
  });
  const terms = given({
    paymentTermDays: input.paymentTermDays,
    leadTimeDays: input.leadTimeDays,
    isBlocked: input.isBlocked,
  });
  if (Object.keys(terms).length === 0) return;
  await tx.supplierAccount.updateMany({
    where: key,
    data: { ...terms, version: { increment: 1 } },
  });
}

const audited = (view: View): Prisma.InputJsonValue => ({
  legalName: view.legalName,
  rc: view.rc,
  nif: view.nif,
  address: view.address,
  paymentTermDays: view.paymentTermDays,
  isBlocked: view.isBlocked,
  isArchived: view.isArchived,
});

export async function createSupplier(
  deps: PurchasingDeps,
  input: Create,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<View> {
  const at = inDossier(ctx);
  const { id } = await deps.partners.directory.create(tx, at, 'SUPPLIER', input);
  await saveTerms(tx, at, id, input);
  const after = await readSupplier(tx, at.dossierId, id);
  await recordAudit(tx, ctx, {
    action: 'purchasing.supplier.created',
    entityType: 'supplier',
    entityId: id,
    after: audited(after),
  });
  return after;
}

export const adoptSupplier = (deps: PurchasingDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const at = inDossier(ctx);
    await deps.partners.directory.addRole(tx, id, 'SUPPLIER');
    await saveTerms(tx, at, id, {});
    await recordAudit(tx, ctx, {
      action: 'purchasing.supplier.adopted',
      entityType: 'supplier',
      entityId: id,
    });
    return readSupplier(tx, at.dossierId, id);
  });

export const updateSupplier = (
  deps: PurchasingDeps,
  id: string,
  { version, isArchived, code: _, ...input }: Update,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const at = inDossier(ctx);
    const before = await readSupplier(tx, at.dossierId, id);
    await deps.partners.directory.update(tx, at, id, version, input);
    await saveTerms(tx, at, id, input);
    if (isArchived) await deps.partners.directory.archive(tx, at, id, version + 1, 'SUPPLIER');
    const after = await readSupplier(tx, at.dossierId, id);
    await recordAudit(tx, ctx, {
      action: 'purchasing.supplier.changed',
      entityType: 'supplier',
      entityId: id,
      before: audited(before),
      after: audited(after),
    });
    return after;
  });

export const supplierStatement = (
  deps: PurchasingDeps,
  id: string,
  { from, to }: { readonly from: string; readonly to: string },
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const at = inDossier(ctx);
    await readSupplier(tx, at.dossierId, id);
    const { opening, entries } = await deps.partners.ledger.statement(tx, at, {
      partnerId: id,
      side: 'SUPPLIER',
      from,
      to,
    });
    let balance = D(opening);
    const items = entries.map((entry) => {
      balance = balance.plus(D(entry.amount));
      return {
        id: entry.id,
        entryDate: entry.date,
        dueDate: entry.dueDate,
        kind: entry.kind,
        reference: entry.reference,
        amount: entry.amount,
        balance: text4(balance),
        purchaseDocumentId: entry.purchaseDocumentId,
        paymentId: entry.paymentId,
      };
    });
    return { openingBalance: opening, closingBalance: text4(balance), items };
  });

export const supplierProducts = (
  deps: PurchasingDeps,
  id: string,
  query: z.output<typeof api.suppliers.products.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    await readSupplier(tx, inDossier(ctx).dossierId, id);
    const contains = { contains: query.q ?? '', mode: 'insensitive' as const };
    const rows = await tx.supplierProduct.findMany({
      where: {
        partnerId: id,
        ...(query.cursor === undefined
          ? {}
          : { product: { sku: { gt: decodeCursor(z.string(), query.cursor) } } }),
        ...(query.q
          ? {
              OR: [
                { supplierSku: contains },
                {
                  product: { OR: [{ sku: contains }, { nameFr: contains }, { nameAr: contains }] },
                },
              ],
            }
          : {}),
      },
      include: { product: true },
      orderBy: { product: { sku: 'asc' } },
      take: query.limit + 1,
    });
    return pageOf(
      rows,
      query.limit,
      (row) => ({
        id: row.productId,
        productId: row.productId,
        sku: row.product.sku,
        nameFr: row.product.nameFr,
        nameAr: row.product.nameAr,
        packagingId: row.packagingId,
        supplierSku: row.supplierSku,
        lastPriceHt: row.lastPriceHt?.toFixed(4) ?? null,
        lastPurchasedOn: dateOrNull(row.lastPurchasedOn),
      }),
      (row) => encodeCursor(row.product.sku),
    );
  });
