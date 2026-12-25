import { readCustomFields } from '../custom-fields/index.js';
import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { text4, D } from './domain/decimal.js';
import type { PackagingRow, ProductRow } from './repository.js';

type Product = z.input<typeof api.product>;

export const amount = (value: { toFixed(): string }): string => text4(D(value));
export const amountOrNull = (value: { toFixed(): string } | null): string | null =>
  value === null ? null : amount(value);

export const presentPackaging = (row: PackagingRow): Product['packagings'][number] => ({
  id: row.id,
  level: row.level,
  nameFr: row.nameFr,
  nameAr: row.nameAr,
  containsId: row.containsId,
  containsQuantity: row.containsQuantity.toFixed(8),
  baseQuantity: row.baseQuantity.toFixed(8),
  grossWeightKg: amountOrNull(row.grossWeightKg),
  volumeM3: amountOrNull(row.volumeM3),
  isSalesDefault: row.isSalesDefault,
  isPurchaseDefault: row.isPurchaseDefault,
  barcodes: row.productBarcodes.map(({ code, type, isPrimary }) => ({ code, type, isPrimary })),
});

export const presentBase = (row: ProductRow, rates: ReadonlyMap<string, string>) => ({
  id: row.id,
  sku: row.sku,
  kind: row.kind,
  nameFr: row.nameFr,
  nameAr: row.nameAr,
  status: row.status,
  tvaCode: row.tvaCode,
  tvaRate: rates.get(row.tvaCode) ?? null,
  unit: {
    id: row.baseUnit.id,
    code: row.baseUnit.code,
    nameFr: row.baseUnit.nameFr,
    nameAr: row.baseUnit.nameAr,
    allowsDecimals: row.baseUnit.allowsDecimals,
  },
  packagings: row.productPackagings.map(presentPackaging),
  tracksLots: row.tracksLots,
});

export const presentProduct = (row: ProductRow, rates: ReadonlyMap<string, string>): Product => ({
  ...presentBase(row, rates),
  familyId: row.familyId,
  brandId: row.brandId,
  shelfLifeDays: row.shelfLifeDays,
  minMarginRate: amountOrNull(row.minMarginRate),
  customFields: readCustomFields(row.customFields),
  minStock: amount(row.minStock),
  maxStock: amountOrNull(row.maxStock),
  hsCode: row.hsCode,
  originCountry: row.originCountry,
  version: row.version,
});
