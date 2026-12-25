import type { api } from '@zaki/contracts';
import { ruleset as rules } from '@zaki/fiscal-engine';
import { z } from 'zod';
import {
  recordAudit,
  type $Enums,
  type Prisma,
  type TenantTx,
} from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateOrNull,
  dateText,
  findProducts,
  invalidField,
  onConstraint,
  pageOf,
  text4,
  toBaseQuantity,
  ZERO,
  type Exact,
} from '../../catalog-colisage/index.js';
import { matching } from '../../partners/index.js';
import { purchaseAmounts } from '../domain/amounts.js';
import type { PurchasingDeps } from '../ports.js';
import * as repo from '../repository.js';
import { missingForTva, readSupplier } from './suppliers.js';

type View = z.input<typeof api.purchaseDocument>;
type Summary = z.input<typeof api.purchaseDocumentSummary>;
export type Type = $Enums.PurchaseDocumentType;
export type Input = z.output<typeof api.purchaseDocuments.create.body>;

/** Which documents a line may come from, and how the two documents are then linked. */
const SOURCES: Readonly<Record<Type, Partial<Record<Type, $Enums.DocumentLinkKind>>>> = {
  BON_COMMANDE: {},
  BON_RECEPTION: { BON_COMMANDE: 'CONVERTS' },
  FACTURE_FOURNISSEUR: { BON_RECEPTION: 'INVOICES', BON_COMMANDE: 'CONVERTS' },
  AVOIR_FOURNISSEUR: { FACTURE_FOURNISSEUR: 'CORRECTS' },
};

// Reading ------------------------------------------------------------------------------

type HeaderRow = Prisma.PurchaseDocumentGetPayload<{ include: { partner: true } }>;
const summary = (row: HeaderRow): Summary => ({
  id: row.id,
  type: row.type,
  status: row.status,
  number: row.number,
  supplierNumber: row.supplierNumber,
  supplierDate: dateOrNull(row.supplierDate),
  issueDate: dateText(row.issueDate),
  dueDate: dateOrNull(row.dueDate),
  expectedOn: dateOrNull(row.expectedOn),
  supplierId: row.partnerId,
  supplierName: row.supplierLegalName ?? row.partner.legalName,
  supplierNameAr: row.partner.legalNameAr,
  warehouseId: row.warehouseId,
  currencyCode: row.currencyCode,
  totalHt: row.totalHt.toFixed(4),
  totalTva: row.totalTva.toFixed(4),
  totalTtc: row.totalTtc.toFixed(4),
  netPayable: row.netPayable.toFixed(4),
  settledAmount: row.settledAmount.toFixed(4),
  settlementStatus: row.settlementStatus,
  fulfilmentStatus: row.fulfilmentStatus,
  cancellationStatus: row.cancellationStatus,
  version: row.version,
});

const left = (use: repo.LineUse | undefined): Exact => {
  const rest = use ? use.quantity.minus(use.used) : ZERO;
  return rest.lt(0) ? ZERO : rest;
};

export async function view(
  deps: PurchasingDeps,
  tx: TenantTx,
  row: repo.DocumentRow,
): Promise<View> {
  const lines = row.purchaseDocumentLines;
  const use = await repo.lineUse(
    tx,
    row,
    lines.map((line) => line.id),
  );
  return {
    ...summary(row),
    exchangeRate: row.exchangeRate.toFixed(8),
    paymentMode: row.paymentMode,
    discountAmount: row.discountAmount.toFixed(4),
    correctsId: row.correctsId,
    returnsGoods: row.returnsGoods,
    notes: row.notes,
    packagingDeposits: [...((await deps.deposits.read(tx, [row.id])).get(row.id) ?? [])],
    packagingDepositTotal: row.packagingDepositTotal.toFixed(4),
    packagingDepositsTyped: row.packagingDepositsTyped,
    lines: lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      productId: line.productId,
      sku: line.product?.sku ?? null,
      packagingId: line.packagingId,
      packagingNameFr: line.packaging?.nameFr ?? null,
      packagingNameAr: line.packaging?.nameAr ?? null,
      description: line.description,
      descriptionAr: line.product?.nameAr ?? null,
      packagingQuantity: line.packagingQuantity.toFixed(4),
      quantity: line.quantity.toFixed(4),
      unitPriceHt: line.unitPriceHt.toFixed(4),
      discountRate: line.discountRate.toFixed(4),
      lineHt: line.lineHt.toFixed(4),
      tvaCode: line.tvaCode,
      tvaRate: line.tvaRate.toFixed(4),
      sourceLineId: line.purchaseLineLinksAsTargetLine[0]?.sourceLineId ?? null,
      remainingQuantity: text4(left(use.get(line.id))),
      tracksLots: line.product?.tracksLots ?? false,
      lotNumber: line.lotNumber,
      productionDate: dateOrNull(line.productionDate),
      expiryDate: dateOrNull(line.expiryDate),
    })),
    taxes: row.purchaseDocumentTaxes.map((tax) => ({
      tvaCode: tax.tvaCode,
      tvaRate: tax.tvaRate.toFixed(4),
      baseHt: tax.baseHt.toFixed(4),
      tvaAmount: tax.tvaAmount.toFixed(4),
      isDeductible: tax.isDeductible,
      nonDeductibleReason: tax.nonDeductibleReason,
    })),
    links: [
      ...row.purchaseDocumentLinksAsTarget.map(({ source }) => ({
        ...linked(source),
        direction: 'SOURCE' as const,
      })),
      ...row.purchaseDocumentLinksAsSource.map(({ target }) => ({
        ...linked(target),
        direction: 'TARGET' as const,
      })),
    ],
    warnings: row.status === 'DRAFT' ? await warningsOf(deps, tx, row) : [],
    validatedAt: row.validatedAt?.toISOString() ?? null,
    validatedBy: row.validatedBy?.fullName ?? null,
  };
}
const linked = (row: { id: string; type: Type; number: string | null }) => ({
  id: row.id,
  type: row.type,
  number: row.number,
});

async function warningsOf(
  deps: PurchasingDeps,
  tx: TenantTx,
  row: repo.DocumentRow,
): Promise<View['warnings']> {
  const warnings: View['warnings'] = [];
  const missing = missingForTva(row.partner);
  if (row.type === 'FACTURE_FOURNISSEUR' && missing.length > 0 && row.totalTva.gt(0)) {
    warnings.push({ code: 'supplier_identity_incomplete', params: { missing: missing.join(',') } });
  }
  if (row.type === 'FACTURE_FOURNISSEUR' && row.paymentMode === 'CASH' && row.rulesetId) {
    const content = await deps.fiscal.rulesetById(tx, row.rulesetId);
    const limit = rules.number(content, 'supplier_cash_limit_ttc');
    if (D(row.totalTtc).gt(limit)) {
      warnings.push({ code: 'cash_over_limit', params: { limit: text4(limit) } });
    }
  }
  if (row.type === 'AVOIR_FOURNISSEUR') return warnings;
  const lines = row.purchaseDocumentLines;
  const known = new Map(
    (
      await tx.supplierProduct.findMany({
        where: {
          partnerId: row.partnerId,
          productId: { in: lines.flatMap((line) => line.productId ?? []) },
        },
      })
    ).map((item) => [`${item.productId} ${item.packagingId ?? ''}`, item.lastPriceHt]),
  );
  const sources = await repo.lineUse(
    tx,
    row,
    lines.flatMap((line) => line.purchaseLineLinksAsTargetLine.map((k) => k.sourceLineId)),
  );
  // Lines before this one that receive the same line of an order.
  const taken = new Map<repo.LineUse, Exact>();
  const receives = row.type === 'BON_RECEPTION' || row.type === 'FACTURE_FOURNISSEUR';
  for (const line of lines) {
    const lineNo = String(line.lineNo);
    const ends = dateOrNull(line.expiryDate);
    if (receives && line.product?.tracksLots && !line.lotNumber) {
      warnings.push({ code: 'lot_missing', params: { lineNo } });
    }
    if (receives && ends !== null && ends <= addDays(dateText(row.issueDate), 90)) {
      warnings.push({ code: 'lot_expires_soon', params: { lineNo, expiryDate: ends } });
    }
    const last = known.get(`${line.productId} ${line.packagingId ?? ''}`);
    // A delivery note without prices leaves zero behind: nothing to compare with.
    if (last && !last.isZero() && !last.eq(netPrice(line))) {
      warnings.push({ code: 'price_changed', params: { lineNo, lastPriceHt: last.toFixed(4) } });
    }
    const source = sources.get(line.purchaseLineLinksAsTargetLine[0]?.sourceLineId ?? '');
    if (source?.documentType !== 'BON_COMMANDE') continue;
    const before = taken.get(source) ?? ZERO;
    taken.set(source, before.plus(D(line.quantity)));
    if (before.plus(D(line.quantity)).gt(left(source))) {
      const remaining = text4(left(source));
      warnings.push({ code: 'more_than_ordered', params: { lineNo, remaining } });
    }
  }
  return warnings;
}

/** Price of one packaging after the discount of its line. */
export const netPrice = (line: {
  unitPriceHt: { toFixed(): string };
  discountRate: { toFixed(): string };
}): string =>
  text4(
    D(line.unitPriceHt)
      .mul(D('100').minus(D(line.discountRate)))
      .div(100),
  );

export const getDocument = (deps: PurchasingDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) =>
    view(deps, tx, await repo.readDocument(tx, inDossier(ctx).dossierId, id)),
  );

export const listDocuments = (
  deps: PurchasingDeps,
  query: z.output<typeof api.purchaseDocuments.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const contains = { contains: query.q ?? '', mode: 'insensitive' as const };
    const isOpen: Prisma.PurchaseDocumentWhereInput = {
      status: 'VALIDATED',
      OR: [
        { fulfilmentStatus: { in: ['OPEN', 'PARTIAL'] } },
        {
          type: 'FACTURE_FOURNISSEUR',
          settlementStatus: { not: 'PAID' },
          cancellationStatus: { not: 'CANCELLED' },
        },
      ],
    };
    const rows = await tx.purchaseDocument.findMany({
      where: {
        dossierId: inDossier(ctx).dossierId,
        // Discarded drafts are kept, and shown only when asked for.
        status: query.status ?? { not: 'DISCARDED' },
        ...(query.type ? { type: query.type } : {}),
        ...(query.supplierId ? { partnerId: query.supplierId } : {}),
        ...(query.from || query.to
          ? {
              issueDate: {
                ...(query.from ? { gte: dateColumn(query.from) } : {}),
                ...(query.to ? { lte: dateColumn(query.to) } : {}),
              },
            }
          : {}),
        AND: [
          query.open === undefined ? {} : query.open === 'true' ? isOpen : { NOT: isOpen },
          query.q
            ? {
                OR: [
                  { number: contains },
                  { supplierNumber: contains },
                  { partner: matching(query.q) },
                ],
              }
            : {},
        ],
        ...(query.cursor === undefined ? {} : { id: { lt: decodeCursor(z.uuid(), query.cursor) } }),
      },
      include: { partner: true },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    return pageOf(rows, query.limit, summary, (row) => encodeCursor(row.id));
  });

// Drafts -------------------------------------------------------------------------------

/** Rates of the day the supplier made the document, or those of the invoice it corrects. */
export async function rulesFor(
  deps: PurchasingDeps,
  tx: TenantTx,
  day: string,
  corrects: { readonly rulesetId: string | null } | null,
) {
  return corrects?.rulesetId
    ? deps.fiscal.rulesetById(tx, corrects.rulesetId)
    : deps.fiscal.rulesetOn(tx, day);
}

async function checked(
  deps: PurchasingDeps,
  tx: TenantTx,
  at: DossierContext,
  type: Type,
  input: Input,
) {
  const supplier = await readSupplier(tx, at.dossierId, input.supplierId);
  if (supplier.isArchived) throw invalidField('supplierId', 'archived');
  // Goods can still be sent back to a blocked supplier, and their credit is welcome.
  if (supplier.isBlocked && type !== 'AVOIR_FOURNISSEUR') {
    throw new AppError('purchasing.supplier_blocked');
  }
  if (type !== 'AVOIR_FOURNISSEUR' && (input.correctsId || input.returnsGoods)) {
    throw invalidField(input.correctsId ? 'correctsId' : 'returnsGoods', 'only_for_avoir');
  }
  const corrects = input.correctsId
    ? await tx.purchaseDocument.findFirst({
        where: {
          id: input.correctsId,
          dossierId: at.dossierId,
          partnerId: supplier.id,
          type: 'FACTURE_FOURNISSEUR',
          status: 'VALIDATED',
        },
      })
    : null;
  if (input.correctsId && !corrects) throw invalidField('correctsId', 'unknown');
  if (corrects?.importFileId && !(await repo.hasGoods(tx, corrects.id))) {
    throw new AppError('purchasing.belongs_to_import');
  }

  const products = new Map(
    (
      await findProducts(
        tx,
        input.lines.flatMap((line) => line.productId ?? []),
      )
    ).map((row) => [row.id, row]),
  );
  const sources = await repo.lineUse(
    tx,
    at,
    input.lines.flatMap((line) => line.sourceLineId ?? []),
  );
  const warehouseId = input.warehouseId ?? (await deps.inventory.defaultWarehouse(tx, at));
  const lines = input.lines.map((line, index) => {
    const fail = (field: string, code: string) => invalidField(`lines.${index}.${field}`, code);
    const quantity = D(line.quantity);
    if (!quantity.gt(0)) throw fail('quantity', 'not_positive');
    const facts = {
      packagingQuantity: text4(quantity),
      unitPriceHt: line.unitPriceHt,
      discountRate: line.discountRate,
      sourceLineId: line.sourceLineId ?? null,
      ...lotFacts(line, fail),
    };
    const source = line.sourceLineId ? sources.get(line.sourceLineId) : undefined;
    if (line.sourceLineId) {
      const fits =
        source?.documentStatus === 'VALIDATED' &&
        source.partnerId === supplier.id &&
        SOURCES[type][source.documentType] !== undefined &&
        (type !== 'AVOIR_FOURNISSEUR' || source.documentId === input.correctsId) &&
        source.productId === (line.productId ?? null);
      if (!fits) throw fail('sourceLineId', 'unknown');
    }
    if (!line.productId) {
      if (facts.lotNumber) throw fail('lotNumber', 'needs_product');
      if (line.packagingId) throw fail('packagingId', 'needs_product');
      if (!line.description) throw fail('description', 'required');
      if (!line.tvaCode) throw fail('tvaCode', 'required');
      return {
        ...facts,
        productId: null,
        packagingId: null,
        warehouseId: null,
        description: line.description,
        tvaCode: line.tvaCode,
        quantity: text4(quantity),
      };
    }
    const product = products.get(line.productId);
    if (!product) throw fail('productId', 'unknown');
    const packaging = product.productPackagings.find((row) =>
      line.packagingId ? row.id === line.packagingId : row.isPurchaseDefault,
    );
    if (!packaging) throw fail('packagingId', 'unknown');
    const base = toBaseQuantity(
      quantity,
      { baseQuantity: D(packaging.baseQuantity) },
      product.baseUnit,
    );
    if (base === null) throw fail('quantity', 'not_whole');
    return {
      ...facts,
      productId: product.id,
      packagingId: packaging.id,
      // An invoice for goods received earlier concerns the place where they were received.
      warehouseId: product.kind === 'GOODS' ? (source?.warehouseId ?? warehouseId) : null,
      description: line.description ?? product.nameFr,
      tvaCode: line.tvaCode ?? product.tvaCode,
      quantity: text4(base),
    };
  });
  // What an order asked for once may arrive in two lots. What was received is billed once.
  const billed = lines.flatMap(({ sourceLineId }) =>
    sourceLineId && sources.get(sourceLineId)?.documentType !== 'BON_COMMANDE'
      ? [sourceLineId]
      : [],
  );
  if (new Set(billed).size !== billed.length) throw invalidField('lines', 'source_repeated');

  const day = input.supplierDate ?? at.fiscalDate;
  if (input.supplierDate && input.supplierDate > at.fiscalDate) {
    throw invalidField('supplierDate', 'in_the_future');
  }
  const legal = await rulesFor(deps, tx, day, corrects);
  const amounts = purchaseAmounts(legal, {
    lines: lines.map((line) => ({ ...line, quantity: line.packagingQuantity })),
    discountAmount: input.discountAmount,
    supplierTva: input.supplierTva,
  });
  const dueDate =
    input.dueDate ??
    (type === 'FACTURE_FOURNISSEUR' ? addDays(day, supplier.paymentTermDays) : null);
  if (dueDate && dueDate < day) throw invalidField('dueDate', 'before_document');
  return {
    header: {
      partnerId: supplier.id,
      warehouseId,
      supplierNumber: input.supplierNumber?.trim() || null,
      supplierDate: input.supplierDate ? dateColumn(input.supplierDate) : null,
      issueDate: dateColumn(at.fiscalDate),
      dueDate: dueDate ? dateColumn(dueDate) : null,
      expectedOn: input.expectedOn ? dateColumn(input.expectedOn) : null,
      paymentMode: input.paymentMode ?? null,
      correctsId: corrects?.id ?? null,
      returnsGoods: input.returnsGoods,
      notes: input.notes ?? null,
      discountAmount: input.discountAmount,
      rulesetId: legal.id,
      totalHt: amounts.totalHt,
      totalTva: amounts.totalTva,
      totalTtc: amounts.totalTtc,
      netPayable: amounts.totalTtc,
      packagingDepositsTyped: input.packagingDeposits !== undefined,
    },
    lines,
    amounts,
    chosenDeposits: input.packagingDeposits,
    /** Documents the lines come from, plus the invoice an avoir names. */
    links: new Map([
      ...(corrects ? [[corrects.id, 'CORRECTS'] as const] : []),
      ...[...sources.values()].map(
        (source) => [source.documentId, SOURCES[type][source.documentType] ?? 'CONVERTS'] as const,
      ),
    ]),
  };
}
/** A lot has a number. Dates alone would say nothing about which goods they concern. */
function lotFacts(line: Input['lines'][number], fail: (field: string, code: string) => AppError) {
  const lotNumber = line.lotNumber || null;
  const [made, ends] = [line.productionDate ?? null, line.expiryDate ?? null];
  if (lotNumber === null && (made !== null || ends !== null)) throw fail('lotNumber', 'required');
  if (made !== null && ends !== null && ends < made) throw fail('expiryDate', 'before_production');
  return {
    lotNumber,
    productionDate: made && dateColumn(made),
    expiryDate: ends && dateColumn(ends),
  };
}
export const addDays = (day: string, days: number): string => {
  const date = dateColumn(day);
  date.setUTCDate(date.getUTCDate() + days);
  return dateText(date);
};

async function storeParts(
  tx: TenantTx,
  at: DossierContext,
  documentId: string,
  { lines, amounts, links }: Awaited<ReturnType<typeof checked>>,
): Promise<void> {
  const own = { tenantId: at.tenantId, dossierId: at.dossierId };
  const rows = lines.map(({ sourceLineId, ...line }, index) => {
    const money = amounts.lines[index];
    if (!money) throw new Error('Every line has amounts');
    return {
      line: {
        ...own,
        ...line,
        ...money,
        id: crypto.randomUUID(),
        documentId,
        lineNo: index + 1,
        createdAt: at.now,
      },
      sourceLineId,
    };
  });
  await tx.purchaseDocumentLine.createMany({ data: rows.map((row) => row.line) });
  await tx.purchaseDocumentTax.createMany({
    data: amounts.taxes.map((tax) => ({ ...own, ...tax, documentId, createdAt: at.now })),
  });
  await tx.purchaseDocumentLink.createMany({
    data: [...links].map(([sourceId, kind]) => ({
      ...own,
      sourceId,
      targetId: documentId,
      kind,
      createdAt: at.now,
    })),
  });
  await tx.purchaseLineLink.createMany({
    data: rows.flatMap(({ line, sourceLineId }) =>
      sourceLineId
        ? [
            {
              ...own,
              sourceLineId,
              targetLineId: line.id,
              quantity: line.quantity,
              createdAt: at.now,
            },
          ]
        : [],
    ),
  });
}

/** The supplier's crates. They follow the goods, so an order has them only for information. */
export async function storeDeposits(
  deps: PurchasingDeps,
  tx: TenantTx,
  at: DossierContext,
  id: string,
  chosen: Input['packagingDeposits'],
): Promise<void> {
  const row = await repo.readDocument(tx, at.dossierId, id);
  const { total } = await deps.deposits.prepare(tx, at, {
    ...depositDocument(row),
    // A credit note that only lowers a price sends nothing back.
    lines:
      row.type === 'AVOIR_FOURNISSEUR' && !row.returnsGoods
        ? []
        : row.purchaseDocumentLines.map((line) => ({
            packagingId: line.packagingId,
            packagingQuantity: line.packagingQuantity.toFixed(4),
          })),
    chosen,
  });
  await tx.purchaseDocument.updateMany({
    where: { id },
    data: { packagingDepositTotal: total, netPayable: text4(D(row.totalTtc).plus(D(total))) },
  });
}
export const depositDocument = (row: repo.DocumentRow) => ({
  kind: 'PURCHASE' as const,
  documentId: row.id,
  partnerId: row.partnerId,
  direction: row.type === 'AVOIR_FOURNISSEUR' ? ('CREDIT' as const) : ('CHARGE' as const),
  sourceDocumentIds: row.purchaseDocumentLinksAsTarget.map((link) => link.sourceId),
});

const badReference = { reference: () => invalidField('warehouseId', 'unknown') };

export async function createDocument(
  deps: PurchasingDeps,
  { type, ...input }: Input,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<View> {
  const at = inDossier(ctx);
  const draft = await checked(deps, tx, at, type, { ...input, type });
  const { id } = await onConstraint(
    tx.purchaseDocument.create({
      data: {
        ...draft.header,
        type,
        tenantId: at.tenantId,
        dossierId: at.dossierId,
        currencyCode: 'DZD',
        createdById: at.userId,
        createdAt: at.now,
      },
      select: { id: true },
    }),
    badReference,
  );
  await storeParts(tx, at, id, draft);
  await storeDeposits(deps, tx, at, id, draft.chosenDeposits);
  return view(deps, tx, await repo.readDocument(tx, at.dossierId, id));
}

export async function openDraft(tx: TenantTx, at: DossierContext, id: string, version: number) {
  const row = await repo.lockDocument(tx, at, id);
  if (row.status !== 'DRAFT') throw new AppError('resource.invalid_state');
  if (row.version !== version) throw new AppError('resource.version_conflict');
  return row;
}

export const updateDocument = (
  deps: PurchasingDeps,
  id: string,
  { version, ...input }: z.output<typeof api.purchaseDocuments.update.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const at = inDossier(ctx);
    const { type } = await openDraft(tx, at, id, version);
    const draft = await checked(deps, tx, at, type, { ...input, type });
    const lines = await tx.purchaseDocumentLine.findMany({
      where: { documentId: id },
      select: { id: true },
    });
    await tx.purchaseLineLink.deleteMany({
      where: { targetLineId: { in: lines.map((line) => line.id) } },
    });
    await tx.purchaseDocumentLine.deleteMany({ where: { documentId: id } });
    await tx.purchaseDocumentTax.deleteMany({ where: { documentId: id } });
    await tx.purchaseDocumentLink.deleteMany({ where: { targetId: id } });
    await storeParts(tx, at, id, draft);
    await onConstraint(
      tx.purchaseDocument.updateMany({
        where: { id },
        data: { ...draft.header, version: { increment: 1 } },
      }),
      badReference,
    );
    await storeDeposits(deps, tx, at, id, draft.chosenDeposits);
    return view(deps, tx, await repo.readDocument(tx, at.dossierId, id));
  });

export const discardDocument = (
  deps: PurchasingDeps,
  id: string,
  { version, reason }: { readonly version: number; readonly reason?: string | undefined },
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const at = inDossier(ctx);
    await openDraft(tx, at, id, version);
    await tx.purchaseDocument.updateMany({
      where: { id },
      data: {
        status: 'DISCARDED',
        discardedAt: at.now,
        discardReason: reason ?? null,
        version: { increment: 1 },
      },
    });
    await recordAudit(tx, ctx, {
      action: 'purchasing.document.discarded',
      entityType: 'purchase_document',
      entityId: id,
      reason: reason ?? null,
    });
    return view(deps, tx, await repo.readDocument(tx, at.dossierId, id));
  });

// The next document --------------------------------------------------------------------

export async function convert(
  deps: PurchasingDeps,
  { sourceIds, to }: z.output<typeof api.purchaseDocuments.convert.body>,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<View> {
  const at = inDossier(ctx);
  const ids = [...new Set(sourceIds)];
  const sources = await repo.findDocuments(tx, at.dossierId, ids);
  const [first] = sources;
  if (!first || sources.length < ids.length) throw invalidField('sourceIds', 'unknown');
  for (const source of sources) {
    if (source.status !== 'VALIDATED') throw new AppError('resource.invalid_state');
    if (SOURCES[to][source.type] === undefined) throw invalidField('sourceIds', 'wrong_type');
    if (source.partnerId !== first.partnerId) throw invalidField('sourceIds', 'other_supplier');
  }
  const isAvoir = to === 'AVOIR_FOURNISSEUR';
  if (isAvoir && sources.length > 1) throw invalidField('sourceIds', 'one_invoice');

  const rows = sources.flatMap((source) => source.purchaseDocumentLines);
  const use = await repo.lineUse(
    tx,
    at,
    rows.map((line) => line.id),
  );
  let discount = ZERO;
  const lines = rows.flatMap((line) => {
    const remaining = left(use.get(line.id));
    if (remaining.isZero()) return [];
    // The part of the document's discount that belongs to what is left.
    const net = D(line.unitPriceHt).mul(D(line.packagingQuantity)).minus(D(line.discountAmount));
    const share = net.toDecimalPlaces(2).minus(D(line.lineHt));
    discount = discount.plus(share.mul(remaining).div(D(line.quantity)));
    return [{ line, remaining }];
  });
  if (lines.length === 0) throw new AppError('resource.invalid_state');
  // The packaging typed at the delivery, unless only a part of it is taken over here.
  const isWhole = lines.every(({ line, remaining }) => remaining.eq(D(line.quantity)));
  const wasTyped = sources.some((source) => source.packagingDepositsTyped);
  const packaging = isWhole && !isAvoir && wasTyped ? await packagingOf(deps, tx, ids) : undefined;
  const products = await findProducts(
    tx,
    lines.flatMap(({ line }) => line.productId ?? []),
  );
  return createDocument(
    deps,
    {
      type: to,
      supplierId: first.partnerId,
      warehouseId: first.warehouseId,
      correctsId: isAvoir ? first.id : null,
      returnsGoods: isAvoir,
      paymentMode: isAvoir ? null : first.paymentMode,
      discountAmount: text4(discount.toDecimalPlaces(2)),
      ...(packaging ? { packagingDeposits: packaging } : {}),
      lines: lines.map(({ line, remaining }) => ({
        productId: line.productId,
        description: line.description,
        discountRate: line.discountRate.toFixed(4),
        tvaCode: line.tvaCode,
        sourceLineId: line.id,
        lotNumber: line.lotNumber,
        productionDate: dateOrNull(line.productionDate),
        expiryDate: dateOrNull(line.expiryDate),
        ...inPackagings(line, remaining, products),
      })),
    },
    ctx,
    tx,
  );
}

async function packagingOf(deps: PurchasingDeps, tx: TenantTx, documentIds: readonly string[]) {
  const counted = new Map<string, Exact>();
  for (const items of (await deps.deposits.read(tx, documentIds)).values()) {
    for (const { returnableId, quantity } of items) {
      counted.set(returnableId, (counted.get(returnableId) ?? ZERO).plus(D(quantity)));
    }
  }
  return [...counted].map(([returnableId, quantity]) => ({
    returnableId,
    quantity: text4(quantity),
  }));
}

/** Whole cartons when the rest is whole cartons. Otherwise single units, at the unit's price. */
function inPackagings(
  line: repo.LineRow,
  remaining: Exact,
  products: Awaited<ReturnType<typeof findProducts>>,
) {
  const same = { packagingId: line.packagingId, unitPriceHt: line.unitPriceHt.toFixed(4) };
  if (!line.packaging) return { ...same, quantity: text4(remaining) };
  const factor = D(line.packaging.baseQuantity);
  const count = remaining.div(factor);
  if (count.isInteger() || remaining.eq(D(line.quantity))) {
    const quantity = count.isInteger() ? text4(count) : line.packagingQuantity.toFixed(4);
    return { ...same, quantity };
  }
  const base = products
    .find((product) => product.id === line.productId)
    ?.productPackagings.find((packaging) => packaging.level === 'BASE');
  return {
    packagingId: base?.id ?? null,
    quantity: text4(remaining),
    unitPriceHt: text4(D(line.unitPriceHt).div(factor)),
  };
}
