import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';

/**
 * The G50 reads `tax_entries` and the client balance reads the partners' ledger. Neither is part
 * of a hashed text, so the check has to compare them with the documents they come from.
 */
let w: World;
let c: Company;
beforeAll(async () => {
  w = await createWorld();
  c = await w.company();
  const cashbox = ok(
    await c.call(api.treasuryAccounts.create, {
      body: { code: 'CAISSE', name: 'Caisse', kind: 'CASHBOX' },
    }),
  );
  const [client, water] = [await c.client(), await c.product()];
  const delivery = await c.product({ kind: 'SERVICE', nameFr: 'Livraison' });
  const lines = [
    { productId: water.id, quantity: '10' },
    { productId: delivery.id, quantity: '1' },
  ];
  const parts = [{ mode: 'CASH', accountId: cashbox.id, amount: '600.0000' }];
  const { document } = ok(
    await c.validate(await c.draft('FACTURE', client.id, lines), { body: { payment: { parts } } }),
  );
  const avoir = ok(
    await c.call(api.salesDocuments.creditNote, {
      params: { id: document.id },
      body: { reason: 'CANCELLATION', returnsGoods: true },
    }),
  );
  ok(await c.validate(avoir));
});
afterAll(() => w.close());

/** What a server administrator can do: switch every protection off, then write. */
const tamper = (sql: string) =>
  w.t.sql(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT`);

async function check() {
  const { reports } = ok(await c.call(api.integrity.verify));
  return reports.flatMap((r) => r.findings.map((f) => [f.code, f.detail.table]));
}
async function during(sql: string, undo: string) {
  await tamper(sql);
  const found = await check();
  await tamper(undo);
  return found;
}
/** Copies a table aside, so that each case starts from the same rows. */
const undoOf = async (table: string) => {
  await w.t.sql(`CREATE TABLE IF NOT EXISTS kept_${table} AS SELECT * FROM ${table}`);
  return `DELETE FROM ${table}; INSERT INTO ${table} SELECT * FROM kept_${table}`;
};

describe('what is derived from hashed documents', () => {
  it('agrees with them while nobody touches it', async () => {
    const kinds = await w.t.sql<{ kind: string }>('SELECT DISTINCT kind::text FROM tax_entries');
    expect(kinds.map((k) => k.kind).sort()).toEqual(['STAMP_DUTY', 'TVA_COLLECTED']);
    expect(await check()).toEqual([]);
  });

  const goods = `kind = 'TVA_COLLECTED' AND tax_amount > 0 AND source_line_key LIKE '%2026-06-15'`;
  it.each([
    ['lowers the TVA of a sale', `UPDATE tax_entries SET tax_amount = 1 WHERE ${goods}`],
    ['removes it', `DELETE FROM tax_entries WHERE ${goods}`],
    [
      'moves it to a later month',
      `UPDATE tax_entries SET tax_point_date = '2026-07-15', original_period = '2026-07-01',
              declared_period = '2026-07-01' WHERE ${goods}`,
    ],
    [
      'gives the sale to another client',
      `UPDATE tax_entries SET partner_nif = '000000000000000' WHERE ${goods}`,
    ],
    ['forgets the stamp duty of a receipt', `DELETE FROM tax_entries WHERE kind = 'STAMP_DUTY'`],
    [
      'invents a deduction',
      `INSERT INTO tax_entries (tenant_id, dossier_id, id, kind, source, source_id, ruleset_id,
              base_ht, tax_amount, tax_point_date, declared_period, original_period)
       SELECT tenant_id, dossier_id, uuidv7(), 'TVA_DEDUCTIBLE', 'PURCHASE_DOCUMENT', uuidv7(),
              ruleset_id, 1000, 190, tax_point_date, declared_period, original_period
         FROM tax_entries WHERE ${goods} LIMIT 1`,
    ],
  ])('is reported when somebody %s', async (_, sql) => {
    const found = await during(sql, await undoOf('tax_entries'));
    expect(found.length).toBeGreaterThan(0);
    for (const one of found) expect(one).toEqual(['TOTALS_MISMATCH', 'tax_entries']);
  });

  it.each([
    ['lowers a debt', `UPDATE partner_ledger_entries SET amount = 1 WHERE kind = 'FACTURE'`],
    ['forgives it', `DELETE FROM partner_ledger_entries WHERE kind = 'FACTURE'`],
    ['forgets a payment', `DELETE FROM partner_ledger_entries WHERE kind = 'PAYMENT'`],
  ])('is reported when somebody %s', async (_, sql) => {
    const found = await during(sql, await undoOf('partner_ledger_entries'));
    expect(found).toEqual([['TOTALS_MISMATCH', 'partner_ledger_entries']]);
  });
});
