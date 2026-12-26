import type { Catalog, ShelfProduct } from '../contract.js';
import { ancestry } from '../domain/margin.js';
import * as repo from '../repository.js';

type Families = Awaited<ReturnType<typeof repo.familyTree>>;

const under = (families: Families, tops: readonly string[]): Set<string> => {
  const wanted = new Set(tops);
  return new Set(
    [...families.keys()].filter((id) => ancestry(id, families).some((above) => wanted.has(above))),
  );
};

function present(row: repo.ProductRow): ShelfProduct {
  const start = row.productPackagings.find((k) => k.isSalesDefault) ?? row.productPackagings[0];
  return {
    id: row.id,
    sku: row.sku,
    nameFr: row.nameFr,
    nameAr: row.nameAr,
    familyId: row.familyId,
    tvaCode: row.tvaCode,
    minStock: row.minStock.toFixed(4),
    allowsDecimals: row.baseUnit.allowsDecimals,
    packagings: row.productPackagings.map((k) => ({
      id: k.id,
      labelFr: k.nameFr,
      labelAr: k.nameAr,
      factor: k.baseQuantity.toFixed(8),
      isDefault: k.id === start?.id,
    })),
  };
}

export const shelf: Catalog['shelf'] = async (tx, request) => {
  const families = await repo.familyTree(tx);
  const rows = await repo.listShelf(tx, {
    text: request.text,
    ids: request.ids,
    familyIds: request.familyId === undefined ? null : [...under(families, [request.familyId])],
    hiddenIds: [...under(families, request.hiddenFamilyIds)],
    after: request.after,
    take: request.limit + 1,
  });
  return {
    products: rows.slice(0, request.limit).map(present),
    hasMore: rows.length > request.limit,
  };
};

export const shelfFamilies: Catalog['shelfFamilies'] = async (tx, hiddenFamilyIds) => {
  const families = await repo.familyTree(tx);
  const hidden = under(families, hiddenFamilyIds);
  const stocked = (await repo.familiesOnShelf(tx)).filter((id) => !hidden.has(id));
  const shown = new Set(stocked.flatMap((id) => ancestry(id, families)));
  return [...families]
    .filter(([id]) => shown.has(id))
    .map(([id, { parentId, nameFr, nameAr }]) => ({ id, parentId, nameFr, nameAr }))
    .sort((a, b) => a.nameFr.localeCompare(b.nameFr, 'fr'));
};
