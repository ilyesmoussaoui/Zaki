import { api } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goods, warehouse } from '../../testing/goods.js';
import { createWorld, ok, type World } from '../../testing/world.js';
import { stockTransferPrint } from './use-cases/print.js';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w?.close());

/** A depot, a shop and a second shop, with goods on the road from the depot to the first shop. */
async function transferred() {
  const c = await w.customer();
  const depot = await warehouse(w, c);
  const shop = await warehouse(w, c, 'ORAN');
  const other = await warehouse(w, c, 'SETIF');
  const product = await goods(c);
  const packagingId = product.packagings.find((k) => k.level === 'BASE')?.id;
  const { id } = ok(
    await c.call(api.stockTransfers.create, {
      body: {
        fromWarehouseId: depot,
        toWarehouseId: shop,
        lines: [{ productId: product.id, packagingId, quantity: '1' }],
      },
    }),
  );
  const keeper = await c.person(['inventory.stock.read']);
  const limit = async (warehouseId: string) =>
    ok(
      await c.call(api.warehouses.setUserAccess, {
        params: { id: keeper.userId },
        body: { items: [{ warehouseId, canIssue: true, canReceive: true }] },
      }),
    );
  return { c, depot, shop, other, id, keeper, limit };
}

describe('a person limited to one depot', () => {
  it('is limited in that company only', async () => {
    const { c, keeper } = await transferred();
    // The same person, limited by the manager of the customer's other company.
    const [first] = await w.t.sql<{ wilaya_id: string }>(
      'SELECT wilaya_id FROM dossiers WHERE id = $1',
      [c.dossierId],
    );
    const dossierId = randomUUID();
    await w.t.insert('dossiers', {
      id: dossierId,
      tenant_id: c.tenantId,
      code: 'DEUX',
      legal_name: 'SARL Deux',
      legal_form: 'SARL',
      rc: '31/00-0000002B27',
      nif: randomUUID().replace(/\D/g, '').padEnd(15, '7').slice(0, 15),
      nis: '003131010000001',
      ai: '31010000001',
      address: 'Oran',
      wilaya_id: first?.wilaya_id,
    });
    const elsewhere = { tenant_id: c.tenantId, dossier_id: dossierId };
    const depot = randomUUID();
    await w.t.insert('warehouses', { ...elsewhere, id: depot, code: 'D2', name: 'Dépôt 2' });
    await w.t.insert('user_warehouse_access', {
      ...elsewhere,
      id: randomUUID(),
      user_id: keeper.userId,
      warehouse_id: depot,
    });

    const seen = ok(await keeper.call(api.warehouses.list)).items.map((row) => row.code);
    expect(seen).toHaveLength(3);
  });

  it('prints only the slips of that depot', async () => {
    const { c, shop, other, id, keeper, limit } = await transferred();
    const slip = () =>
      c.read((tx) => stockTransferPrint(tx, { ...c.context(), userId: keeper.userId }, id));
    await limit(shop);
    expect(await slip()).toMatchObject({ slipType: 'TRANSFER' });
    await limit(other);
    expect(await slip()).toBeNull();
  });
});

describe('the slip of a transfer', () => {
  it('is gone with the module, like the transfer itself', async () => {
    const { c, id } = await transferred();
    w.rights.set(c.tenantId, { modules: { multi_warehouse: false } });
    expect(await c.call(api.stockTransfers.get, { params: { id } })).toMatchObject({ status: 404 });
    expect(await c.read((tx) => stockTransferPrint(tx, c.context(), id))).toBeNull();
  });
});
