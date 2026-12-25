import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  alreadyExists,
  D,
  dateColumn,
  findProducts,
  invalidField,
  notFound,
  onConstraint,
  ONE,
  round2,
  round4,
  text4,
  toBaseQuantity,
  type Exact,
} from '../../catalog-colisage/index.js';
import { inDinars, total } from '../domain/landed-cost.js';
import type { ImportDeps } from '../ports.js';
import * as repo from '../repository.js';
import { BEFORE_RECEPTION, change } from './files.js';

type Input = Omit<z.output<typeof api.importFiles.addInvoice.body>, 'version'>;

async function checkedLines(tx: TenantTx, input: Input) {
  const rows = await findProducts(
    tx,
    input.lines.map((line) => line.productId),
  );
  const products = new Map(rows.map((row) => [row.id, row]));
  return input.lines.map((line, index) => {
    const fail = (field: string, code: string) => invalidField(`lines.${index}.${field}`, code);
    const product = products.get(line.productId);
    if (!product) throw fail('productId', 'unknown');
    // A service is never received: it is a charge of the file.
    if (product.kind !== 'GOODS') throw fail('productId', 'not_goods');
    if (product.status === 'ARCHIVED') throw fail('productId', 'archived');
    const packaging = product.productPackagings.find((row) =>
      line.packagingId ? row.id === line.packagingId : row.isPurchaseDefault,
    );
    if (!packaging) throw fail('packagingId', 'unknown');
    const count = D(line.quantity);
    const quantity = toBaseQuantity(
      count,
      { baseQuantity: D(packaging.baseQuantity) },
      product.baseUnit,
    );
    if (!quantity?.gt(0)) throw fail('quantity', 'not_whole');
    if (line.productionDate && line.expiryDate && line.expiryDate < line.productionDate) {
      throw fail('expiryDate', 'before_production');
    }
    const measure = (typed: string | null | undefined, each: { toFixed(): string } | null) => {
      const value = typed ? D(typed) : each && round4(D(each).mul(count));
      return value ? text4(value) : null;
    };
    const amount = round2(D(line.unitPriceForeign).mul(count));
    return {
      amount,
      row: {
        lineNo: index + 1,
        productId: product.id,
        packagingId: packaging.id,
        packagingQuantity: text4(count),
        quantity: text4(quantity),
        unitPriceForeign: line.unitPriceForeign,
        amountForeign: text4(amount),
        hsCode: line.hsCode?.trim() || product.hsCode,
        netWeightKg: measure(line.weightKg, packaging.grossWeightKg),
        volumeM3: measure(line.volumeM3, packaging.volumeM3),
        lotNumber: line.lotNumber?.trim() || null,
        productionDate: line.productionDate ? dateColumn(line.productionDate) : null,
        expiryDate: line.expiryDate ? dateColumn(line.expiryDate) : null,
      },
    };
  });
}

/** One dinar is one dinar. Any other rate would create money. */
export function checkRate(currencyCode: string, rate: Exact): void {
  if (currencyCode === 'DZD' && !rate.eq(ONE)) throw invalidField('exchangeRate', 'must_be_one');
}

async function prepared(tx: TenantTx, at: DossierContext, file: repo.FileRow, input: Input) {
  const { currencyCode } = file;
  const rate = D(input.exchangeRate);
  checkRate(currencyCode, rate);
  if (input.invoiceDate > at.fiscalDate) throw invalidField('invoiceDate', 'in_the_future');
  if (input.dueDate && input.dueDate < input.invoiceDate) {
    throw invalidField('dueDate', 'before_document');
  }
  const lines = await checkedLines(tx, input);
  const amounts = lines.map((line) => line.amount);
  await repo.rememberRate(tx, at, {
    currencyCode,
    date: input.invoiceDate,
    rate: input.exchangeRate,
    source: 'INVOICE',
  });
  return {
    header: {
      number: input.number,
      invoiceDate: dateColumn(input.invoiceDate),
      dueDate: input.dueDate ? dateColumn(input.dueDate) : null,
      currencyCode,
      exchangeRate: input.exchangeRate,
      amountForeign: text4(total(amounts)),
      amountDzd: text4(total(inDinars(amounts, rate))),
      fileId: input.fileId ?? null,
    },
    lines: lines.map((line) => line.row),
  };
}
const badInvoice = {
  duplicate: alreadyExists('number'),
  reference: () => invalidField('fileId', 'unknown'),
};

const writeLines = (
  tx: TenantTx,
  at: DossierContext,
  invoiceId: string,
  lines: Awaited<ReturnType<typeof prepared>>['lines'],
) =>
  tx.importInvoiceLine.createMany({
    data: lines.map((line) => ({
      ...line,
      tenantId: at.tenantId,
      dossierId: at.dossierId,
      invoiceId,
      createdAt: at.now,
    })),
  });

export async function addInvoice(
  deps: ImportDeps,
  id: string,
  { version, ...input }: z.output<typeof api.importFiles.addInvoice.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const at = inDossier(ctx);
  return change(deps, tx, at, { id, version, while: BEFORE_RECEPTION }, async (file) => {
    const { header, lines } = await prepared(tx, at, file, input);
    const invoice = await onConstraint(
      tx.importInvoice.create({
        data: {
          ...header,
          tenantId: at.tenantId,
          dossierId: at.dossierId,
          importFileId: id,
          createdAt: at.now,
        },
        select: { id: true },
      }),
      badInvoice,
    );
    await writeLines(tx, at, invoice.id, lines);
  });
}

const known = (file: repo.FileRow, invoiceId: string): repo.InvoiceRow => {
  const invoice = file.importInvoices.find((row) => row.id === invoiceId);
  if (!invoice) throw notFound();
  return invoice;
};

export const updateInvoice = (
  deps: ImportDeps,
  { id, partId }: { id: string; partId: string },
  { version, ...input }: z.output<typeof api.importFiles.updateInvoice.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const at = inDossier(ctx);
    return change(deps, tx, at, { id, version, while: BEFORE_RECEPTION }, async (file) => {
      known(file, partId);
      const { header, lines } = await prepared(tx, at, file, input);
      await onConstraint(
        tx.importInvoice.updateMany({ where: { id: partId }, data: header }),
        badInvoice,
      );
      await tx.importInvoiceLine.deleteMany({ where: { invoiceId: partId } });
      await writeLines(tx, at, partId, lines);
    });
  });

export const removeInvoice = (
  deps: ImportDeps,
  { id, partId }: { id: string; partId: string },
  { version }: { version: number },
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, (tx) =>
    change(deps, tx, inDossier(ctx), { id, version, while: BEFORE_RECEPTION }, async (file) => {
      known(file, partId);
      await tx.importInvoice.deleteMany({ where: { id: partId } });
    }),
  );
