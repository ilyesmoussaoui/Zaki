import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFiscalDz } from '../../fiscal-dz/index.js';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';

/**
 * The G50 reads `tax_entries` and the client balance reads the partners' ledger. Neither is part
 * of a hashed text, so the check has to compare them with the documents they come from.
 */
let w: World;
let c: Company;
beforeAll(async () => {
  w = await createWorld(({ db, audit }) => [
    createFiscalDz({ db, chain: audit, probes: [], clients: () => Promise.resolve(new Map()) }),
  ]);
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
      'calls it late',
      `UPDATE tax_entries SET is_late = true, declared_period = '2026-07-01' WHERE ${goods}`,
    ],
    [
      'calls the stamp duty of a receipt late',
      `UPDATE tax_entries SET is_late = true, declared_period = '2026-07-01'
        WHERE kind = 'STAMP_DUTY'`,
    ],
    [
      'lowers the TVA of a service that was paid',
      `UPDATE tax_entries SET base_ht = 0, tax_amount = 0
        WHERE kind = 'TVA_COLLECTED' AND tax_amount > 0 AND source_line_key !~ '-06-15$'`,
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

describe('a month whose return was filed', () => {
  const params = { month: '2026-06' };
  beforeAll(async () => {
    const water = await c.product();
    const delivery = await c.product({ kind: 'SERVICE', nameFr: 'Transport', price: '333.3300' });
    const client = await c.client();
    const lines = [
      { productId: water.id, quantity: '3' },
      { productId: delivery.id, quantity: '1' },
    ];
    const bl = ok(await c.validate(await c.draft('BL', client.id, lines))).document;
    w.clock.now = new Date('2026-07-05T09:00:00.000Z');
    const { version } = ok(await c.call(api.g50.get, { params }));
    const ready = ok(await c.call(api.g50.markReady, { params, body: { version } }));
    const body = { version: ready.version, filedOn: '2026-07-05', reference: 'JBT-1' };
    ok(await c.call(api.g50.file, { params, body }));

    // Delivered in June and invoiced in July: its TVA is late, and nobody did anything wrong.
    const invoice = ok(
      await c.call(api.salesDocuments.convert, { params: { id: bl.id }, body: { to: 'FACTURE' } }),
    );
    const till = ok(
      await c.call(api.treasuryAccounts.create, {
        body: { code: 'CAISSE2', name: 'Caisse 2', kind: 'CASHBOX' },
      }),
    );
    const parts = [{ mode: 'CASH', accountId: till.id, amount: '100.0000' }];
    ok(await c.validate(invoice, { body: { payment: { parts } } }));
  });

  it('may be followed by late entries and part payments', async () => {
    const late = await w.t.sql('SELECT 1 FROM tax_entries WHERE is_late');
    expect(late.length).toBeGreaterThan(0);
    expect(await check()).toEqual([]);
  });

  it.each([
    [
      'moves an entry out of it',
      `UPDATE tax_entries SET is_late = true, declared_period = '2026-07-01'
        WHERE kind = 'STAMP_DUTY' AND NOT is_late AND declared_period = '2026-06-01'`,
    ],
    [
      'puts one into it',
      `UPDATE tax_entries SET is_late = false, declared_period = original_period WHERE is_late`,
    ],
  ])('no longer adds up when somebody %s', async (_, sql) => {
    await w.t.sql('DROP TABLE kept_tax_entries');
    const found = await during(sql, await undoOf('tax_entries'));
    expect(found).toContainEqual(['TOTALS_MISMATCH', 'tax_entries']);
    expect(await check()).toEqual([]);
  });
});
