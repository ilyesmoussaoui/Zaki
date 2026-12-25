import type { api } from '@zaki/contracts';
import { z } from 'zod';
import {
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateText,
  pageOf,
  round4,
  text4,
  text8,
} from '../../catalog-colisage/index.js';
import type { ImportDeps } from '../ports.js';

const position = z.tuple([z.iso.date(), z.uuid()]);

/** One line per product and reception, at the cost that stock received. Latest first. */
export const listLandedCosts = (
  deps: ImportDeps,
  query: z.output<typeof api.landedCosts.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { dossierId } = inDossier(ctx);
    const [day, last] = query.cursor ? decodeCursor(position, query.cursor) : [];
    const contains = { contains: query.q ?? '', mode: 'insensitive' as const };
    const receivedOn = (when: { lt: Date } | { equals: Date }) => ({
      invoice: { importFile: { receivedOn: when } },
    });
    const rows = await tx.importInvoiceLine.findMany({
      where: {
        dossierId,
        bookedCost: { not: null },
        ...(query.productId ? { productId: query.productId } : {}),
        AND: [
          day && last
            ? {
                OR: [
                  receivedOn({ lt: dateColumn(day) }),
                  { ...receivedOn({ equals: dateColumn(day) }), id: { lt: last } },
                ],
              }
            : {},
          query.q
            ? {
                OR: [
                  {
                    product: {
                      OR: [{ sku: contains }, { nameFr: contains }, { nameAr: contains }],
                    },
                  },
                  { invoice: { importFile: { number: contains } } },
                  { invoice: { importFile: { partner: { legalName: contains } } } },
                ],
              }
            : {},
        ],
      },
      include: {
        product: { include: { baseUnit: true } },
        invoice: { include: { importFile: { include: { partner: true } } } },
      },
      orderBy: [{ invoice: { importFile: { receivedOn: 'desc' } } }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const received = rows.flatMap((row) => {
      const { receivedOn: on } = row.invoice.importFile;
      return on && row.bookedCost ? [{ row, on, booked: D(row.bookedCost) }] : [];
    });
    return pageOf(
      received,
      query.limit,
      ({ row, on, booked }) => {
        const { invoice, product } = row;
        const quantity = D(row.quantity);
        const goods = D(row.amountForeign).mul(D(invoice.exchangeRate));
        return {
          id: row.id,
          importFileId: invoice.importFileId,
          importNumber: invoice.importFile.number,
          supplierName: invoice.importFile.partner.legalName,
          receivedOn: dateText(on),
          productId: row.productId,
          sku: product.sku,
          nameFr: product.nameFr,
          nameAr: product.nameAr,
          baseUnit: product.baseUnit.code,
          quantity: text4(quantity),
          currencyCode: invoice.currencyCode,
          unitPriceForeign: text4(round4(D(row.amountForeign).div(quantity))),
          exchangeRate: text8(D(invoice.exchangeRate)),
          landedUnitCost: text4(round4(booked.div(quantity))),
          coefficient: goods.isZero() ? null : text4(round4(booked.div(goods))),
        };
      },
      ({ row, on }) => encodeCursor([dateText(on), row.id]),
    );
  });
