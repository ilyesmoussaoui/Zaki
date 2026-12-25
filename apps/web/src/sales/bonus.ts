import { api, type ApiClient } from '@zaki/contracts';
import { isZero } from '../decimal.js';
import { newKey, type DraftStore } from './draft.js';

/**
 * Buy ten, get one: asks the price engine what a line earns, and keeps the free line under it
 * in step. A line that already comes from an earlier paper keeps what that paper granted.
 */
export async function followBonus(call: ApiClient, store: DraftStore, key: string): Promise<void> {
  const find = () => store.snapshot().lines.find((line) => line.key === key);
  const line = find();
  if (!line?.productId || !line.packagingId || line.isFreeGoods || line.sourceLineId) return;
  const { quantity, packagingId } = line;
  const { client } = store.snapshot();
  const { lines } = await call(api.pricing.quote, {
    body: {
      clientId: client?.id ?? null,
      lines: [{ productId: line.productId, packagingId, quantity }],
    },
  });
  const now = find();
  // Something newer was typed while we asked: its own question is on the way.
  if (!now || now.quantity !== quantity || now.packagingId !== packagingId) return;
  const free = lines[0]?.freeUnits;
  const earned = store.snapshot().lines.find((other) => other.bonusOf === key);
  if (!free || isZero(free.quantity)) {
    if (earned) store.remove(earned.key);
    return;
  }
  if (earned?.productId === free.productId && earned.packagingId === free.packagingId) {
    if (earned.quantity !== free.quantity) store.update(earned.key, { quantity: free.quantity });
    return;
  }
  const product =
    free.productId === now.productId && free.packagingId === now.packagingId
      ? null
      : await call(api.products.get, { params: { id: free.productId } });
  const pack = product?.packagings.find(({ id }) => id === free.packagingId);
  if (earned) store.remove(earned.key);
  store.insert(
    {
      key: newKey(),
      productId: free.productId,
      sku: product?.sku ?? now.sku,
      name: product?.nameFr ?? now.name,
      nameAr: product ? product.nameAr : now.nameAr,
      packagingId: free.packagingId,
      packagingLabel: pack?.nameFr ?? now.packagingLabel,
      packagingLabelAr: pack ? pack.nameAr : now.packagingLabelAr,
      unitFactor: pack?.baseQuantity ?? now.unitFactor,
      quantity: free.quantity,
      warehouseId: now.warehouseId,
      isFreeGoods: true,
      promotionId: free.promotionId,
      bonusOf: key,
    },
    key,
  );
}
