import { webcrypto } from 'node:crypto';
import { createDeviceKeys, webCryptoSigner } from '@zaki/sync-protocol';
import { asUpdates, NODE, sampleDay, TENANT } from '../mock/day.js';
import { install, VanDatabase, type Engine } from '../src/engine/index.js';
import { outboxStore } from '../src/sync/store.js';

if (!('subtle' in globalThis.crypto)) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}

let count = 0;

/** A phone with the day's preparation on it, and a clock the test moves by hand. */
export async function phone(change: (day: ReturnType<typeof sampleDay>) => void = () => undefined) {
  const db = new VanDatabase(`test-${(count += 1).toString()}`);
  const clock = { now: Date.parse('2027-01-04T06:40:00.000Z') };
  const engine: Engine = {
    db,
    now: () => (clock.now += 1_000),
    random: (bytes) => void crypto.getRandomValues(bytes),
  };
  const day = sampleDay();
  change(day);
  await install(engine, asUpdates(day));
  const signer = await webCryptoSigner(await createDeviceKeys());
  const who = { tenantId: TENANT, nodeId: NODE };
  return { db, engine, clock, day, signer, who, store: outboxStore(db, who, signer) };
}
export type Phone = Awaited<ReturnType<typeof phone>>;

export const visitOf = async (p: Phone, code: string): Promise<string> => {
  const client = p.day.clients.find((c) => c.code === code);
  const visit = await p.db.visits
    .where('clientId')
    .equals(client?.id ?? '')
    .first();
  if (!visit) throw new Error(`No visit for ${code}`);
  return visit.id;
};
export const productOf = (p: Phone, sku: string) => {
  const product = p.day.products.find((x) => x.sku === sku);
  if (!product) throw new Error(sku);
  return product;
};
export const cart = (p: Phone, items: Record<string, number>) =>
  Object.entries(items).map(([sku, quantity]) => {
    const product = productOf(p, sku);
    return {
      productId: product.id,
      packagingId: product.salesPackagingId,
      quantity: quantity.toString(),
    };
  });
