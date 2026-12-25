import type { api, BodyOf } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { multiply, typing } from '../decimal.js';

let counter = 0;
const key = () => `p${++counter}`;

export interface PackDraft {
  readonly key: string;
  /** The saved level, and what it held: a level that holds something else is a new level. */
  readonly id: string | undefined;
  readonly savedQuantity: string | undefined;
  level: api.PackagingLevel;
  nameFr: string;
  nameAr: string;
  containsQuantity: string;
  barcodes: string;
  grossWeightKg: string | null;
  volumeM3: string | null;
}
export interface ProductDraft {
  sku: string;
  kind: 'GOODS' | 'SERVICE';
  nameFr: string;
  nameAr: string;
  familyId: string;
  brandId: string;
  baseUnitId: string;
  tvaCode: string;
  shelfLifeDays: string;
  minMarginRate: string;
  minStock: string;
  maxStock: string;
  hsCode: string;
  originCountry: string;
  tracksLots: boolean;
  packs: readonly PackDraft[];
  sold: string;
  bought: string;
}

export const newPack = (level: api.PackagingLevel, nameFr: string, nameAr: string): PackDraft => ({
  key: key(),
  id: undefined,
  savedQuantity: undefined,
  level,
  nameFr,
  nameAr,
  containsQuantity: level === 'BASE' ? '1' : '',
  barcodes: '',
  grossWeightKg: null,
  volumeM3: null,
});

export function draftOf(product: api.Product | undefined, unit?: api.Unit): ProductDraft {
  const packs = product
    ? product.packagings.map((pack) => ({
        key: key(),
        id: pack.id,
        savedQuantity: typing(pack.containsQuantity),
        level: pack.level,
        nameFr: pack.nameFr,
        nameAr: pack.nameAr ?? '',
        containsQuantity: typing(pack.containsQuantity),
        barcodes: pack.barcodes.map(({ code }) => code).join(' '),
        grossWeightKg: pack.grossWeightKg,
        volumeM3: pack.volumeM3,
      }))
    : [newPack('BASE', unit?.nameFr ?? '', unit?.nameAr ?? '')];
  const seat = (key: 'isSalesDefault' | 'isPurchaseDefault') =>
    packs[Math.max(0, product?.packagings.findIndex((pack) => pack[key]) ?? 0)]?.key ?? '';
  return {
    sku: product?.sku ?? '',
    kind: product?.kind ?? 'GOODS',
    nameFr: product?.nameFr ?? '',
    nameAr: product?.nameAr ?? '',
    familyId: product?.familyId ?? '',
    brandId: product?.brandId ?? '',
    baseUnitId: product?.unit.id ?? unit?.id ?? '',
    tvaCode: product?.tvaCode ?? '',
    shelfLifeDays: product?.shelfLifeDays == null ? '' : String(product.shelfLifeDays),
    minMarginRate: typing(product?.minMarginRate),
    minStock: typing(product?.minStock ?? '0'),
    maxStock: typing(product?.maxStock),
    hsCode: product?.hsCode ?? '',
    originCountry: product?.originCountry ?? '',
    tracksLots: product?.tracksLots ?? false,
    packs,
    sold: seat('isSalesDefault'),
    bought: seat('isPurchaseDefault'),
  };
}

const orNull = (typed: string) => typed.trim() || null;
/** A figure for the server, or the text itself, which the check of the form then refuses. */
const wire = (typed: string) => parseDecimalInput(typed) ?? typed;
const wireOrNull = (typed: string) => (typed.trim() === '' ? null : wire(typed));

export function bodyOf(draft: ProductDraft, { lots }: { lots: boolean }) {
  return {
    sku: draft.sku.trim().toUpperCase(),
    kind: draft.kind,
    nameFr: draft.nameFr.trim(),
    nameAr: orNull(draft.nameAr),
    familyId: draft.familyId || null,
    brandId: draft.brandId || null,
    baseUnitId: draft.baseUnitId,
    tvaCode: draft.tvaCode,
    shelfLifeDays: (draft.shelfLifeDays.trim() === ''
      ? null
      : /^\d+$/.test(draft.shelfLifeDays.trim())
        ? Number(draft.shelfLifeDays)
        : draft.shelfLifeDays) as number | null,
    minMarginRate: wireOrNull(draft.minMarginRate),
    minStock: wireOrNull(draft.minStock) ?? '0',
    maxStock: wireOrNull(draft.maxStock),
    hsCode: orNull(draft.hsCode),
    originCountry: orNull(draft.originCountry)?.toUpperCase() ?? null,
    // The field does not exist for a company without the lots module.
    ...(lots ? { tracksLots: draft.tracksLots } : {}),
    packagings: draft.packs.map((pack) => ({
      ...(pack.id && pack.containsQuantity === pack.savedQuantity ? { id: pack.id } : {}),
      level: pack.level,
      nameFr: pack.nameFr.trim(),
      nameAr: orNull(pack.nameAr),
      containsQuantity: pack.level === 'BASE' ? '1' : wire(pack.containsQuantity),
      grossWeightKg: pack.grossWeightKg,
      volumeM3: pack.volumeM3,
      isSalesDefault: pack.key === draft.sold,
      isPurchaseDefault: pack.key === draft.bought,
      barcodes: pack.barcodes
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map((code, index) => ({ code, isPrimary: index === 0 })),
    })),
  } satisfies BodyOf<typeof api.products.create>;
}

/** How many base units one of this level holds, or null while a figure is missing. */
export function heldBy(packs: readonly PackDraft[], index: number): string | null {
  let held = '1';
  for (const pack of packs.slice(1, index + 1)) {
    const quantity = parseDecimalInput(pack.containsQuantity);
    if (quantity === null) return null;
    held = multiply(held, quantity);
  }
  return held;
}
