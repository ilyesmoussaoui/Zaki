import type { CustomFieldValues } from '@zaki/contracts';
import type { LegalRuleset } from '@zaki/fiscal-engine';
import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../platform/kernel/index.js';
import type { ProductFacts } from '../../catalog-colisage/index.js';
import { customFieldsToSave, readCustomFields } from '../../custom-fields/index.js';
import { addDays, fromDbDate, fromNullableDate, toDbDate } from '../domain/calendar.js';
import { invalidField } from '../domain/errors.js';
import { canBecome, linkKindOf, type SalesType } from '../domain/flow.js';
import { D, text4, ZERO } from '../domain/money.js';
import { computeTotals } from '../domain/totals.js';
import { requireClient, requireSalesRep, type ClientRow } from '../repository/clients.js';
import { findDocuments, newIds, type DocumentRow, type LineRow } from '../repository/documents.js';
import type { SalesDeps } from '../ports.js';
import { packagingUseCases } from './packaging.js';

export type DraftInput = Omit<z.output<typeof api.salesDocuments.save.body>, 'version'>;
type LineInput = DraftInput['lines'][number];

/** One line of a draft with everything resolved except the amounts. */
export interface DraftLine {
  readonly id: string;
  readonly productId: string | null;
  readonly packagingId: string | null;
  readonly warehouseId: string | null;
  readonly description: string;
  readonly descriptionAr: string | null;
  readonly packagingLabel: string | null;
  readonly packagingQuantity: string;
  /** In base units. */
  readonly quantity: string;
  readonly unitPriceHt: string;
  readonly priceListItemId: string | null;
  readonly discountRate: string;
  readonly isFreeGoods: boolean;
  readonly promotionId: string | null;
  readonly freeForLineId: string | null;
  readonly tvaCode: string;
  readonly isService: boolean;
  readonly sourceLineId: string | null;
  readonly lots: readonly { readonly lotId: string; readonly quantity: string }[];
}

export interface DraftHeader {
  readonly type: 'DEVIS' | 'BC' | 'BL' | 'FACTURE';
  readonly invoiceKind: 'STANDARD' | 'RECAPITULATIVE' | null;
  readonly partnerId: string;
  readonly issueDate: string;
  readonly dueDate: string | null;
  readonly validUntil: string | null;
  readonly deliveryDate: string | null;
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly warehouseId: string | null;
  readonly priceTierId: string | null;
  readonly salesRepId: string | null;
  readonly paymentMode: NonNullable<DraftInput['paymentTerms']>;
  readonly discount: { readonly rate: string } | { readonly amount: string } | undefined;
  readonly customFields: CustomFieldValues;
  readonly customerOrderRef: string | null;
  readonly deliveryAddress: string | null;
  readonly vehiclePlate: string | null;
  readonly driverName: string | null;
  readonly driverIdNumber: string | null;
  readonly notes: string | null;
  readonly internalNotes: string | null;
  /** As typed. Undefined: what the lines or the earlier documents call for. */
  readonly packagingDeposits: DraftInput['packagingDeposits'];
}

/** How long a Devis holds when nobody says otherwise. */
const QUOTE_DAYS = 30;

/** Base units of a quantity. Refuses what the stock cannot count. */
export function baseQuantity(packagingQuantity: string, factor: string, path: string): string {
  const exact = D(packagingQuantity).times(D(factor));
  const kept = text4(exact);
  if (!D(kept).eq(exact)) throw invalidField(path, 'not_whole');
  return kept;
}

export async function defaultWarehouse(tx: TenantTx, d: DossierContext): Promise<string | null> {
  const found = await tx.warehouse.findFirst({
    where: { dossierId: d.dossierId, isDefault: true, archivedAt: null },
    select: { id: true },
  });
  return found?.id ?? null;
}

async function requireWarehouses(tx: TenantTx, d: DossierContext, ids: readonly string[]) {
  const wanted = [...new Set(ids)];
  const known = await tx.warehouse.count({
    where: { dossierId: d.dossierId, id: { in: wanted }, archivedAt: null },
  });
  if (known !== wanted.length) throw invalidField('warehouseId', 'unknown');
}

/** The TVA code a product bears on this sale, before anyone chooses another. */
export async function tvaPolicy(tx: TenantTx, d: DossierContext, client: ClientRow) {
  const { taxRegime } = await tx.dossier.findFirstOrThrow({
    where: { id: d.dossierId },
    select: { taxRegime: true },
  });
  // Under the flat-rate tax a company may not charge TVA at all.
  if (taxRegime === 'IFU') return () => 'IFU_NONE';
  return (normal: string) => (client.tvaExempt ? 'FRANCHISE' : normal);
}

export function draftingUseCases(deps: SalesDeps) {
  const { catalog, fiscal } = deps;
  const packaging = packagingUseCases(deps);

  /** The header a user typed, completed with the client's terms. */
  function headerOf(
    d: DossierContext,
    type: DraftHeader['type'],
    input: DraftInput,
    client: ClientRow,
    before: DocumentRow | null,
    warehouseId: string | null,
    customFields: CustomFieldValues,
  ): DraftHeader {
    if (input.globalDiscountRate !== undefined && input.globalDiscountAmount !== undefined) {
      throw invalidField('globalDiscountAmount', 'rate_or_amount');
    }
    const issueDate = input.issueDate ?? (before ? fromDbDate(before.issueDate) : d.fiscalDate);
    if (issueDate > d.fiscalDate) throw invalidField('issueDate', 'future');
    const dueDate = input.dueDate ?? addDays(issueDate, client.account.paymentTermDays);
    if (type === 'FACTURE' && dueDate < issueDate) throw invalidField('dueDate', 'before_issue');
    const validUntil = input.validUntil ?? addDays(issueDate, QUOTE_DAYS);
    if (type === 'DEVIS' && validUntil < issueDate) {
      throw invalidField('validUntil', 'before_issue');
    }
    return {
      type,
      invoiceKind: type === 'FACTURE' ? 'STANDARD' : null,
      partnerId: client.id,
      issueDate,
      dueDate: type === 'FACTURE' ? dueDate : null,
      validUntil: type === 'DEVIS' ? validUntil : null,
      deliveryDate: type === 'BL' || type === 'FACTURE' ? issueDate : null,
      periodStart: null,
      periodEnd: null,
      warehouseId,
      priceTierId: client.account.priceTierId,
      salesRepId:
        input.salesRepId === undefined
          ? before?.partnerId === client.id
            ? before.salesRepId
            : client.account.salesRepId
          : input.salesRepId,
      paymentMode: input.paymentTerms ?? before?.paymentMode ?? 'ON_CREDIT',
      discount:
        input.globalDiscountRate !== undefined
          ? { rate: input.globalDiscountRate }
          : input.globalDiscountAmount !== undefined
            ? { amount: input.globalDiscountAmount }
            : undefined,
      customFields,
      customerOrderRef: input.customerOrderRef ?? null,
      deliveryAddress: input.deliveryAddress ?? null,
      vehiclePlate: input.vehiclePlate ?? null,
      driverName: input.driverName ?? null,
      driverIdNumber: input.driverIdNumber ?? null,
      notes: input.notes ?? null,
      internalNotes: input.internalNotes ?? null,
      packagingDeposits: input.packagingDeposits,
    };
  }

  /** Lines as typed, priced, with the bonus goods of the promotions. */
  async function resolveLines(
    tx: TenantTx,
    d: DossierContext,
    header: DraftHeader,
    client: ClientRow,
    inputs: readonly LineInput[],
    sources: ReadonlyMap<string, LineRow>,
  ): Promise<DraftLine[]> {
    const kept = inputs
      .map((input, index) => ({ input, index }))
      // A promotion works its gifts out again. One that was already delivered stays as it is.
      .filter(({ input }) => !(input.isFreeGoods && input.promotionId && !input.sourceLineId));
    const productIds = kept.flatMap(({ input }) => (input.productId ? [input.productId] : []));
    const facts = await catalog.products(tx, [...new Set(productIds)]);
    const defaultCode = await tvaPolicy(tx, d, client);

    const asked = kept.map(({ input, index }) => {
      const path = `lines.${index}`;
      const source = input.sourceLineId === undefined ? null : sources.get(input.sourceLineId);
      if (source === undefined) throw invalidField(`${path}.sourceLineId`, 'unknown');
      if (source && source.productId !== input.productId) {
        throw invalidField(`${path}.productId`, 'differs_from_source');
      }
      const product = input.productId === null ? null : facts.get(input.productId);
      if (product === undefined) throw invalidField(`${path}.productId`, 'unknown');
      const packaging = product && packagingOf(product, input, source, path);
      return { input, path, source, product, packaging };
    });

    const priced = await catalog.price(tx, d, {
      date: header.issueDate,
      partnerId: client.id,
      priceTierId: header.priceTierId,
      // Goods that come from an earlier document keep the price agreed there.
      lines: asked.flatMap(({ input, product, packaging, source }, key) =>
        product && packaging && !source
          ? [
              {
                key: `${key}`,
                productId: product.id,
                packagingId: packaging.id,
                packagingQuantity: input.quantity,
              },
            ]
          : [],
      ),
    });
    const priceOf = new Map(priced.lines.map((line) => [line.key, line]));
    // Goods given by hand show their normal price, but earn no bonus of their own.
    const gifts = priced.freeGoods.filter((gift) => !asked[Number(gift.forKey)]?.input.isFreeGoods);
    const ids = await newIds(tx, asked.length + gifts.length);
    const idAt = (index: number) => {
      const id = ids[index];
      if (!id) throw new Error('One id was made for every line');
      return id;
    };

    const lines = asked.map(({ input, path, source, product, packaging }, key): DraftLine => {
      const list = priceOf.get(`${key}`);
      const isFreeGoods = input.isFreeGoods ?? source?.isFreeGoods ?? false;
      const unitPriceHt =
        input.unitPriceHt ??
        list?.unitPriceHt ??
        (source ? text4(D(source.unitPriceHt)) : isFreeGoods ? '0.0000' : undefined);
      if (unitPriceHt === undefined) throw invalidField(`${path}.unitPriceHt`, 'no_price');
      const description = input.description ?? source?.description ?? product?.nameFr;
      if (description === undefined) throw invalidField(`${path}.description`, 'required');
      const isService = product?.kind === 'SERVICE';
      return {
        id: idAt(key),
        productId: product?.id ?? null,
        packagingId: packaging?.id ?? null,
        warehouseId:
          product && !isService
            ? (input.warehouseId ?? source?.warehouseId ?? header.warehouseId)
            : null,
        description,
        descriptionAr: source?.descriptionAr ?? product?.nameAr ?? null,
        packagingLabel: packaging?.labelFr ?? null,
        packagingQuantity: text4(D(input.quantity)),
        quantity: baseQuantity(input.quantity, packaging?.factor ?? '1', `${path}.quantity`),
        unitPriceHt: text4(D(unitPriceHt)),
        priceListItemId: input.unitPriceHt === undefined ? (list?.priceListItemId ?? null) : null,
        discountRate: isFreeGoods
          ? '100.0000'
          : text4(
              D(input.discountRate ?? list?.discountRate ?? source?.discountRate.toFixed(4) ?? '0'),
            ),
        isFreeGoods,
        promotionId: isFreeGoods
          ? (source?.promotionId ?? null)
          : (list?.promotionId ?? source?.promotionId ?? null),
        freeForLineId: null,
        tvaCode: input.tvaCode ?? source?.tvaCode ?? defaultCode(product?.tvaCode ?? 'TVA19'),
        isService,
        sourceLineId: source?.id ?? null,
        lots: input.lots ?? [],
      };
    });
    const bonuses = await bonusLines(tx, d, header, client, gifts, defaultCode);
    const given = bonuses.map((bonus, index) => ({
      ...bonus.line,
      id: idAt(asked.length + index),
      freeForLineId: idAt(Number(bonus.forKey)),
    }));
    // Under the line that earned them, on the screen and on paper.
    return lines.flatMap((line) => [
      line,
      ...given.filter((gift) => gift.freeForLineId === line.id),
    ]);
  }

  async function bonusLines(
    tx: TenantTx,
    d: DossierContext,
    header: DraftHeader,
    client: ClientRow,
    free: Awaited<ReturnType<typeof catalog.price>>['freeGoods'],
    defaultCode: (normal: string) => string,
  ): Promise<{ forKey: string; line: Omit<DraftLine, 'id' | 'freeForLineId'> }[]> {
    if (free.length === 0) return [];
    const facts = await catalog.products(tx, [...new Set(free.map((f) => f.productId))]);
    // Its normal price is printed beside the 100 % discount.
    const prices = await catalog.price(tx, d, {
      date: header.issueDate,
      partnerId: client.id,
      priceTierId: header.priceTierId,
      lines: free.map((f, key) => ({ ...f, key: `${key}` })),
    });
    return free.map((f, index) => {
      const product = facts.get(f.productId);
      const packaging = product?.packagings.find((p) => p.id === f.packagingId);
      if (!product || !packaging) throw new Error(`Promotion ${f.promotionId} gives nothing known`);
      return {
        forKey: f.forKey,
        line: {
          productId: product.id,
          packagingId: packaging.id,
          warehouseId: product.kind === 'SERVICE' ? null : header.warehouseId,
          description: product.nameFr,
          descriptionAr: product.nameAr,
          packagingLabel: packaging.labelFr,
          packagingQuantity: f.packagingQuantity,
          quantity: baseQuantity(f.packagingQuantity, packaging.factor, 'lines'),
          unitPriceHt: prices.lines[index]?.unitPriceHt ?? '0.0000',
          priceListItemId: null,
          discountRate: '100.0000',
          isFreeGoods: true,
          promotionId: f.promotionId,
          tvaCode: defaultCode(product.tvaCode),
          isService: product.kind === 'SERVICE',
          sourceLineId: null,
          lots: [],
        },
      };
    });
  }

  /** Writes the header, lines, amounts and links of a draft. Replaces what was there. */
  async function write(
    tx: TenantTx,
    d: DossierContext,
    id: string,
    header: DraftHeader,
    lines: readonly DraftLine[],
    sources: readonly DocumentRow[],
    rules: LegalRuleset,
  ): Promise<void> {
    const numbered = lines.map((line, index) => ({ ...line, lineNo: index + 1 }));
    const totals = computeTotals(rules, numbered, header.discount);
    const amounts = new Map(totals.lines.map((line) => [line.lineNo, line]));
    const owner = { tenantId: d.tenantId, dossierId: d.dossierId };

    await clearLines(tx, id);
    const deposit = await packaging.onDraft(tx, d, {
      id,
      partnerId: header.partnerId,
      lines: numbered,
      sources,
      chosen: header.packagingDeposits,
    });
    await tx.salesDocument.updateMany({
      where: { id, dossierId: d.dossierId },
      data: {
        partnerId: header.partnerId,
        invoiceKind: header.invoiceKind,
        issueDate: toDbDate(header.issueDate),
        dueDate: header.dueDate && toDbDate(header.dueDate),
        validUntil: header.validUntil && toDbDate(header.validUntil),
        deliveryDate: header.deliveryDate && toDbDate(header.deliveryDate),
        periodStart: header.periodStart && toDbDate(header.periodStart),
        periodEnd: header.periodEnd && toDbDate(header.periodEnd),
        warehouseId: header.warehouseId,
        priceTierId: header.priceTierId,
        salesRepId: header.salesRepId,
        paymentMode: header.paymentMode,
        customFields: header.customFields,
        customerOrderRef: header.customerOrderRef,
        deliveryAddress: header.deliveryAddress,
        vehiclePlate: header.vehiclePlate,
        driverName: header.driverName,
        driverIdNumber: header.driverIdNumber,
        notes: header.notes,
        internalNotes: header.internalNotes,
        rulesetId: rules.id,
        grossHt: text4(totals.gross),
        lineDiscountTotal: text4(totals.lineDiscount),
        globalDiscountRate:
          header.discount && 'rate' in header.discount ? header.discount.rate : '0',
        globalDiscountAmount: text4(totals.documentDiscount),
        totalHt: text4(totals.ht),
        totalTva: text4(totals.tva),
        totalTtc: text4(totals.ttc),
        packagingDepositTotal: text4(deposit),
        packagingDepositsTyped: header.packagingDeposits !== undefined,
        netPayable: text4(totals.ttc.plus(deposit)),
      },
    });
    await tx.salesDocumentLine.createMany({
      data: numbered.map(({ isService: _service, sourceLineId: _source, lots: _lots, ...line }) => {
        const amount = amounts.get(line.lineNo);
        if (!amount) throw new Error(`Line ${line.lineNo} has no amounts`);
        return {
          ...owner,
          ...line,
          documentId: id,
          discountAmount: text4(amount.discount),
          globalDiscountShare: text4(amount.documentDiscountShare),
          lineHt: text4(amount.ht),
          tvaRate: text4(amount.tvaRate),
        };
      }),
    });
    await tx.salesLineLot.createMany({
      data: numbered.flatMap((line) =>
        line.lots.map((lot) => ({ ...owner, ...lot, lineId: line.id, isManualChoice: true })),
      ),
    });
    await tx.salesDocumentTax.createMany({
      data: totals.rows.map((tax) => ({
        ...owner,
        documentId: id,
        tvaCode: tax.tvaCode,
        tvaRate: text4(tax.tvaRate),
        baseHt: text4(tax.baseHt),
        tvaAmount: text4(tax.tvaAmount),
        serviceHt: text4(tax.serviceHt),
        serviceTva: text4(tax.serviceTva),
      })),
    });
    await linkSources(
      tx,
      d,
      id,
      numbered.flatMap((line) =>
        line.sourceLineId
          ? [{ sourceLineId: line.sourceLineId, targetLineId: line.id, quantity: line.quantity }]
          : [],
      ),
      sources,
    );
  }

  return {
    write,
    headerOf,
    resolveLines,

    /** Prices and stores what a user typed. `before` is the draft as it was, if it existed. */
    async compose(
      tx: TenantTx,
      d: DossierContext,
      id: string,
      type: DraftHeader['type'],
      input: DraftInput,
      before: DocumentRow | null,
    ): Promise<void> {
      const client = await requireClient(tx, d.dossierId, input.clientId);
      if (client.archivedAt) throw invalidField('clientId', 'archived');
      if (input.salesRepId) await requireSalesRep(tx, d.dossierId, input.salesRepId);
      const sourceIds = before?.salesDocumentLinksAsTarget.map((link) => link.sourceId) ?? [];
      const sources = await findDocuments(tx, d.dossierId, sourceIds);
      if (sources.some((source) => source.partnerId !== client.id)) {
        // The BLs and orders behind this draft belong to someone else.
        throw invalidField('clientId', 'differs_from_source');
      }
      const warehouseId =
        input.warehouseId ?? before?.warehouseId ?? (await defaultWarehouse(tx, d));
      const customFields = await customFieldsToSave(tx, d, {
        entity: 'SALES_DOCUMENT',
        input: input.customFields,
        previous: before?.customFields ?? null,
        isDraft: true,
      });
      const header = headerOf(d, type, input, client, before, warehouseId, customFields);
      await requireWarehouses(
        tx,
        d,
        [warehouseId, ...input.lines.map((line) => line.warehouseId)].flatMap((w) => w ?? []),
      );
      const rules = await fiscal.rulesetOn(tx, header.issueDate);
      const sourceLines = new Map(
        sources.flatMap((source) => source.salesDocumentLines.map((line) => [line.id, line])),
      );
      const lines = await resolveLines(tx, d, header, client, input.lines, sourceLines);
      for (const [index, line] of input.lines.entries()) {
        if (line.tvaCode && !rules.tvaRates.some((rate) => rate.code === line.tvaCode)) {
          throw invalidField(`lines.${index}.tvaCode`, 'unknown');
        }
      }
      await write(tx, d, id, header, lines, sources, rules);
    },
  };
}

export async function clearLines(tx: TenantTx, documentId: string): Promise<void> {
  await tx.salesLineLink.deleteMany({ where: { targetLine: { documentId } } });
  await tx.salesLineLot.deleteMany({ where: { line: { documentId } } });
  await tx.salesDocumentLine.deleteMany({ where: { documentId } });
  await tx.salesDocumentTax.deleteMany({ where: { documentId } });
  await tx.salesDocumentLink.deleteMany({ where: { targetId: documentId } });
}

/** Links a draft to the lines it delivers, invoices or credits, and to their documents. */
export async function linkSources(
  tx: TenantTx,
  d: DossierContext,
  targetId: string,
  links: readonly Omit<Prisma.SalesLineLinkCreateManyInput, 'tenantId' | 'dossierId'>[],
  sources: readonly DocumentRow[],
): Promise<void> {
  const owner = { tenantId: d.tenantId, dossierId: d.dossierId };
  await tx.salesLineLink.createMany({ data: links.map((link) => ({ ...owner, ...link })) });
  const used = new Set(links.map((link) => link.sourceLineId));
  await tx.salesDocumentLink.createMany({
    data: sources
      .filter((source) => source.salesDocumentLines.some((line) => used.has(line.id)))
      .map((source) => ({
        ...owner,
        targetId,
        sourceId: source.id,
        kind: linkKindOf(source.type),
      })),
  });
}

function packagingOf(
  product: ProductFacts,
  input: LineInput,
  source: LineRow | null,
  path: string,
): ProductFacts['packagings'][number] {
  const id = input.packagingId ?? source?.packagingId;
  const found =
    id === undefined || id === null
      ? (product.packagings.find((p) => p.isBase) ?? product.packagings[0])
      : product.packagings.find((p) => p.id === id);
  if (!found) throw invalidField(`${path}.packagingId`, 'unknown');
  return found;
}

/** Refuses a step the chain does not have, such as an avoir on a Devis. */
export function requireStep(source: DocumentRow, to: SalesType): void {
  if (source.status !== 'VALIDATED') {
    throw new AppError('resource.invalid_state', { params: { state: source.status } });
  }
  if (!canBecome(source.type, to)) throw invalidField('to', 'not_possible');
}

/** The header of a draft made from validated documents. */
export function headerFrom(
  d: DossierContext,
  type: DraftHeader['type'],
  source: DocumentRow,
  client: ClientRow,
): DraftHeader {
  return {
    type,
    invoiceKind: type === 'FACTURE' ? 'STANDARD' : null,
    partnerId: source.partnerId,
    issueDate: d.fiscalDate,
    dueDate: type === 'FACTURE' ? addDays(d.fiscalDate, client.account.paymentTermDays) : null,
    validUntil: null,
    // The goods of a BL were delivered on its own date.
    deliveryDate:
      type === 'BC'
        ? null
        : source.type === 'BL'
          ? (fromNullableDate(source.deliveryDate) ?? fromDbDate(source.issueDate))
          : d.fiscalDate,
    periodStart: null,
    periodEnd: null,
    warehouseId: source.warehouseId,
    priceTierId: source.priceTierId,
    salesRepId: source.salesRepId,
    paymentMode: source.paymentMode ?? 'ON_CREDIT',
    discount: D(source.globalDiscountRate).gt(ZERO)
      ? { rate: source.globalDiscountRate.toFixed(4) }
      : undefined,
    customFields: readCustomFields(source.customFields),
    customerOrderRef: source.customerOrderRef,
    deliveryAddress: source.deliveryAddress,
    vehiclePlate: source.vehiclePlate,
    driverName: source.driverName,
    driverIdNumber: source.driverIdNumber,
    notes: source.notes,
    internalNotes: source.internalNotes,
    packagingDeposits: undefined,
  };
}
