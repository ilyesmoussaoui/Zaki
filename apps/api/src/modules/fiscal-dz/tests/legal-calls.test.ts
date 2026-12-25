import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../../platform/kernel/index.js';
import {
  createTenant,
  createTestDatabase,
  dossierContext,
  giveHomeNode,
  newId,
  publishLegalRulesets,
  type TestDatabase,
  type TestTenant,
} from '../../../testing/index.js';
import { fiscalDz, type NewTaxEntry } from '../index.js';

const NOW = new Date('2027-01-04T08:15:30.120Z');
let t: TestDatabase;
let rulesetId: string;

beforeAll(async () => {
  t = await createTestDatabase();
  const drafts = await t.sql<{ code: string }>('SELECT code FROM legal_rulesets');
  expect(drafts.length).toBeGreaterThan(0);
});
afterAll(() => t.close());

interface Company extends TestTenant {
  readonly nodeId: string;
  readonly warehouseId: string;
}
async function company(): Promise<Company> {
  const tenant = await createTenant(t);
  const warehouse = await t.insert('warehouses', {
    tenant_id: tenant.tenantId,
    dossier_id: tenant.dossierId,
    id: await newId(t),
    code: 'D1',
    name: 'Depot',
  });
  return { ...tenant, nodeId: await giveHomeNode(t, tenant), warehouseId: String(warehouse.id) };
}

/** `auditIsca.begin` belongs to another module. These tests lock the company row instead. */
async function begin(tx: TenantTx, ctx: DossierContext, nodeId: string): Promise<ValidationScope> {
  await tx.$queryRaw`SELECT 1 AS ok FROM dossiers
    WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${ctx.dossierId}::uuid FOR NO KEY UPDATE`;
  return { ...ctx, nodeId, chainId: nodeId };
}
const inCompany = <T>(c: Company, work: (tx: TenantTx, v: ValidationScope) => Promise<T>) => {
  const ctx = dossierContext(c, NOW);
  return t.db.withTenant(ctx, async (tx) => work(tx, await begin(tx, ctx, c.nodeId)));
};

describe('legal rulesets', () => {
  it('gives nothing until one is published, then the one of the day', async () => {
    const c = await company();
    const on = (date: string) => t.db.withTenant(c, (tx) => fiscalDz.rulesetOn(tx, date));
    const missing = { code: 'fiscal.ruleset_missing' };
    await expect(on('2027-01-04')).rejects.toMatchObject(missing);

    await publishLegalRulesets(t);
    const [y2026, y2027] = [await on('2026-12-31'), await on('2027-01-01')];
    expect([y2026.effectiveTo, y2027.effectiveFrom]).toEqual(['2026-12-31', '2027-01-01']);
    expect(y2027.tvaRates.map((r) => r.code)).toContain('TVA19');
    rulesetId = y2027.id;
    expect(await t.db.withTenant(c, (tx) => fiscalDz.rulesetById(tx, y2026.id))).toEqual(y2026);
    await expect(on('2019-01-01')).rejects.toMatchObject(missing);
  });

  it('refuses rates that were changed behind its back', async () => {
    const c = await company();
    // Only a superuser who switches the triggers off can do this.
    const change = (rate: number) =>
      t.sql(
        `BEGIN; SET LOCAL session_replication_role = replica;
         UPDATE legal_tva_rates SET rate = ${rate}
          WHERE code = 'TVA9' AND ruleset_id = '${rulesetId}'; COMMIT`,
      );
    await change(8);
    await expect(
      t.db.withTenant(c, (tx) => fiscalDz.rulesetOn(tx, '2027-01-04')),
    ).rejects.toMatchObject({ code: 'fiscal.ruleset_invalid' });
    await change(9);
    await t.db.withTenant(c, (tx) => fiscalDz.rulesetOn(tx, '2027-01-04'));
  });
});

describe('legal numbers', () => {
  const count = (c: Company, issueDate = '2027-01-04', fail = false) =>
    inCompany(c, async (tx, v) => {
      const n = await fiscalDz.allocateNumber(tx, v, {
        documentType: 'INVENTORY_COUNT',
        issueDate,
      });
      if (fail) throw new Error('stop');
      await tx.inventoryCount.create({
        data: {
          tenantId: v.tenantId,
          dossierId: v.dossierId,
          warehouseId: c.warehouseId,
          countDate: new Date(issueDate),
          number: n.number,
          numberValue: n.numberValue,
          seriesId: n.seriesId,
        },
      });
      return n.number;
    });

  it('stay continuous with 50 documents at once, every fifth of which fails', async () => {
    const c = await company();
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) => count(c, '2027-01-04', i % 5 === 0)),
    );
    const numbers = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])).sort();
    expect(numbers).toEqual(
      Array.from({ length: 40 }, (_, i) => `INV-2027-${String(i + 1).padStart(6, '0')}`),
    );
  });

  it('never go back in time, and start again each year', async () => {
    const c = await company();
    expect(await count(c, '2027-01-05')).toBe('INV-2027-000001');
    await expect(count(c, '2027-01-04')).rejects.toMatchObject({
      code: 'fiscal.date_regression',
      details: { params: { lastIssueDate: '2027-01-05' } },
    });
    expect(await count(c, '2027-01-05')).toBe('INV-2027-000002');
    expect(await count(c, '2028-01-01')).toBe('INV-2028-000001');
  });

  it('cannot be taken and not used, or taken from a closed series', async () => {
    const c = await company();
    await expect(
      inCompany(c, (tx, v) =>
        fiscalDz.allocateNumber(tx, v, { documentType: 'DEVIS', issueDate: '2027-01-04' }),
      ),
    ).rejects.toThrow(/NUMBER_GAP/);
    await count(c);
    await t.sql(
      `UPDATE numbering_series SET status = 'CLOSED', closed_at = now(), closed_reason = 'lost'
        WHERE dossier_id = $1`,
      [c.dossierId],
    );
    await expect(count(c)).rejects.toMatchObject({ code: 'fiscal.series_closed' });
  });

  it('go on in a series of its own when another server takes over during the year', async () => {
    const c = await company();
    expect(await count(c)).toBe('INV-2027-000001');
    await inCompany(c, (tx, v) => fiscalDz.closeSeries(tx, v, c.nodeId, 'RESTORED'));
    await t.sql(`UPDATE sync_nodes SET status = 'RETIRED', code = 'OLD' WHERE id = $1`, [c.nodeId]);
    const moved = { ...c, nodeId: await giveHomeNode(t, c) };
    expect(await count(moved)).toBe('INV-HOME-2027-000001');
    expect(await count(moved)).toBe('INV-HOME-2027-000002');
    expect(await count(moved, '2028-01-02')).toBe('INV-2028-000001');
  });

  it('of a van follow each other in its own series', async () => {
    const c = await company();
    const series = {
      documentType: 'INVENTORY_COUNT',
      fiscalYear: 2027,
      seriesCode: 'V03',
      nodeId: c.nodeId,
    } as const;
    const taken = (numberValue: bigint) =>
      inCompany(c, async (tx, v) => {
        await fiscalDz.openDeviceSeries(tx, v, series);
        const n = await fiscalDz.importNumber(tx, v, {
          documentType: 'INVENTORY_COUNT',
          seriesCode: 'V03',
          issueDate: '2027-01-04',
          numberValue,
        });
        await tx.inventoryCount.create({
          data: {
            tenantId: v.tenantId,
            dossierId: v.dossierId,
            warehouseId: c.warehouseId,
            countDate: new Date('2027-01-04'),
            number: n.number,
            numberValue: n.numberValue,
            seriesId: n.seriesId,
          },
        });
        return n.number;
      });
    await expect(taken(2n)).rejects.toMatchObject({ code: 'fiscal.number_not_next' });
    expect(await taken(1n)).toBe('INV-V03-2027-000001');
    await expect(taken(1n)).rejects.toMatchObject({
      details: { params: { expected: '2', received: '1' } },
    });
  });
});

describe('tax entries', () => {
  const partner = {
    name: 'SARL Fournisseur',
    nif: '001216098765432',
    rc: '16/00-0000001B27',
    ai: '16010000001',
    address: 'Alger',
    dgiRegistrationNo: null,
  };
  async function supplier(c: Company) {
    const id = await newId(t);
    await t.insert('partners', {
      tenant_id: c.tenantId,
      id,
      code: id.slice(-8),
      legal_name: partner.name,
      is_supplier: true,
    });
    return { id, ...partner };
  }
  const purchase = (over: Partial<NewTaxEntry> = {}): NewTaxEntry => ({
    kind: 'TVA_DEDUCTIBLE',
    source: 'PURCHASE_DOCUMENT',
    sourceId: '0193f000-0000-7000-8000-0000000000b1',
    sourceLineKey: 'TVA19',
    rulesetId,
    tvaCode: 'TVA19',
    rate: '19.0000',
    baseHt: '1000000.0000',
    taxAmount: '190000.0000',
    taxPointDate: '2027-01-04',
    document: { number: 'F-77', date: '2027-01-04' },
    partner: null,
    ...over,
  });
  const entries = (c: Company) =>
    t.sql<Record<string, string | boolean | null>>(
      `SELECT kind::text, source::text, base_ht::text, tax_amount::text, declared_period::text,
              original_period::text, is_late, is_deductible, non_deductible_reason::text,
              prorata_rate::text, tax_point_date::text
         FROM tax_entries WHERE dossier_id = $1 ORDER BY id`,
      [c.dossierId],
    );
  async function filing(c: Company, period: string, revision: number, status: 'OPEN' | 'FILED') {
    // Written around the triggers: filing itself is tested with the G50.
    const rectifies = revision
      ? `(SELECT id FROM g50_filings WHERE dossier_id = '${c.dossierId}' AND period = '${period}' AND revision = ${revision - 1})`
      : 'NULL';
    await t.sql(
      `BEGIN; SET LOCAL session_replication_role = replica;
       INSERT INTO g50_filings (tenant_id, dossier_id, id, period, revision, rectifies_id, status, ruleset_id, filed_on, record_hash)
       VALUES ('${c.tenantId}', '${c.dossierId}', uuidv7(), '${period}', ${revision}, ${rectifies},
               '${status}', '${rulesetId}', ${status === 'FILED' ? "'2027-02-10', repeat('a', 64)" : 'NULL, NULL'});
       COMMIT`,
    );
  }

  it('go to the first month that is not filed, and a corrective return opens its month', async () => {
    const c = await company();
    const record = (sourceId: string) =>
      inCompany(c, async (tx, v) =>
        fiscalDz.recordTax(tx, v, [
          purchase({ sourceId, kind: 'TVA_COLLECTED', source: 'SALES_DOCUMENT' }),
        ]),
      );
    await record(await newId(t));
    await filing(c, '2027-01-01', 0, 'FILED');
    await filing(c, '2027-02-01', 0, 'FILED');
    await record(await newId(t));
    await filing(c, '2027-01-01', 1, 'OPEN');
    await record(await newId(t));
    expect(
      (await entries(c)).map((e) => [e.declared_period, e.original_period, e.is_late]),
    ).toEqual([
      ['2027-01-01', '2027-01-01', false],
      ['2027-03-01', '2027-01-01', true],
      ['2027-01-01', '2027-01-01', false],
    ]);
  });

  it('refuse a deduction without a supplier, or after the deadline', async () => {
    const c = await company();
    const s = await supplier(c);
    await inCompany(c, async (tx, v) => {
      await fiscalDz.recordTax(tx, v, [
        purchase({ sourceLineKey: 'a' }),
        purchase({ sourceLineKey: 'b', partner: { ...s, nif: ' ' } }),
        purchase({ sourceLineKey: 'c', partner: s }),
        purchase({
          sourceLineKey: 'd',
          partner: s,
          document: { number: 'F-1', date: '2024-12-31' },
        }),
        purchase({
          sourceLineKey: 'e',
          partner: s,
          deductible: { ok: false, reason: 'EXEMPT_USE' },
        }),
        // TVA paid to customs: the declaration is enough.
        purchase({ sourceLineKey: 'f', source: 'IMPORT_CHARGE' }),
        purchase({ sourceLineKey: 'g', source: 'IMPORT_CHARGE', document: null }),
      ]);
    });
    expect((await entries(c)).map((e) => e.non_deductible_reason)).toEqual([
      'MISSING_IDENTITY',
      'MISSING_IDENTITY',
      null,
      'EXPIRED',
      'EXEMPT_USE',
      null,
      'MISSING_IDENTITY',
    ]);
  });

  it('give back the TVA of an invoice paid in cash, once, and undo it with the payment', async () => {
    const c = await company();
    const s = await supplier(c);
    await t.insert('dossier_prorata', {
      tenant_id: c.tenantId,
      dossier_id: c.dossierId,
      id: await newId(t),
      year: 2027,
      rate: 80,
    });
    const [invoice, avoir, payment, reversal] = await Promise.all([1, 2, 3, 4].map(() => newId(t)));
    if (!invoice || !avoir || !payment || !reversal) throw new Error('ids');
    const pay = (paymentId: string) =>
      inCompany(c, (tx, v) =>
        fiscalDz.regulariseCashPurchase(tx, v, {
          purchaseDocumentId: invoice,
          avoirIds: [avoir],
          paymentId,
          paymentDate: '2027-02-03',
        }),
      );
    await inCompany(c, async (tx, v) => {
      await fiscalDz.recordTax(tx, v, [
        purchase({ sourceId: invoice, partner: s }),
        purchase({
          sourceId: avoir,
          partner: s,
          baseHt: '-100000.0000',
          taxAmount: '-19000.0000',
        }),
      ]);
    });
    // 171,000 of TVA, of which 80 % had been deducted.
    expect(await pay(payment)).toBe('136800.0000');
    expect(await pay(await newId(t))).toBe('0.0000');

    const undo = () =>
      inCompany(c, (tx, v) =>
        fiscalDz.reverseTax(tx, v, {
          source: 'PAYMENT',
          sourceId: payment,
          by: { source: 'PAYMENT', sourceId: reversal },
          date: '2027-03-01',
          document: null,
        }),
      );
    await undo();
    await undo();
    const given = (await entries(c)).filter((e) => e.kind === 'TVA_REGULARISATION');
    expect(given.map((e) => [e.tax_amount, e.declared_period])).toEqual([
      ['152000.0000', '2027-02-01'],
      ['-15200.0000', '2027-02-01'],
      ['-152000.0000', '2027-03-01'],
      ['15200.0000', '2027-03-01'],
    ]);
    expect(await pay(await newId(t))).toBe('136800.0000');
  });
});
