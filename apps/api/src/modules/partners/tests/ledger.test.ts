import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EntitlementSnapshot } from '@zaki/contracts';
import type { TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import {
  createTenant,
  createTestDatabase,
  newId,
  type TestDatabase,
  type TestTenant,
} from '../../../testing/index.js';
import { createPartners, type NewLedgerEntry, type SettlementChange } from '../index.js';

let t: TestDatabase;
let tenant: TestTenant;
let v: ValidationScope;
let client: string;
const changes: SettlementChange[] = [];
const follow = {
  settlementChanged: async (_tx: TenantTx, _v: ValidationScope, change: SettlementChange) =>
    void changes.push(change),
};
const partners = createPartners({ CUSTOMER: follow, SUPPLIER: follow });
const { ledger } = partners;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.close());
beforeEach(async () => {
  tenant = await createTenant(t);
  changes.length = 0;
  v = {
    tenantId: tenant.tenantId,
    dossierId: tenant.dossierId,
    userId: tenant.userId,
    requestId: 'test',
    now: new Date('2027-03-10T09:00:00Z'),
    fiscalDate: '2027-03-10',
    // Every switch is off. The ledger reads neither the rights nor the chain.
    entitlements: { modules: {}, flags: {} } as EntitlementSnapshot,
    nodeId: await newId(t),
    chainId: await newId(t),
  };
  client = await partner('CUSTOMER');
});

const work = <T>(fn: (tx: TenantTx) => Promise<T>) => t.db.withTenant(v, fn);
const partner = async (role: 'CUSTOMER' | 'SUPPLIER') =>
  (await work((tx) => partners.directory.create(tx, v, role, { legalName: `Sarl ${role}` }))).id;
const account = (partnerId = client) => ({ partnerId, side: 'CUSTOMER' }) as const;
const balance = (partnerId = client) => work((tx) => ledger.balance(tx, v, account(partnerId)));
const openItems = (partnerId = client) => work((tx) => ledger.openItems(tx, v, account(partnerId)));
const remaining = async () =>
  Object.fromEntries((await openItems()).map((i) => [i.reference, i.remaining]));

const post = async (entry: Partial<NewLedgerEntry> & { amount: string }) =>
  (
    await work((tx) =>
      ledger.post(tx, v, {
        ...account(),
        kind: 'PAYMENT',
        date: '2027-03-01',
        dueDate: null,
        reference: null,
        label: null,
        ...entry,
      }),
    )
  ).entryId;

async function document(type: 'FACTURE' | 'AVOIR'): Promise<string> {
  const id = await newId(t);
  await t.insert('sales_documents', {
    id,
    tenant_id: tenant.tenantId,
    dossier_id: tenant.dossierId,
    type,
    issue_date: '2027-03-01',
    partner_id: client,
    ...(type === 'FACTURE' ? { invoice_kind: 'STANDARD' } : {}),
    ...(type === 'AVOIR'
      ? {
          avoir_kind: 'PARTIAL',
          avoir_reason: 'RETURN',
          corrects_id: await document('FACTURE'),
        }
      : {}),
  });
  return id;
}
const invoice = async (amount: string, reference: string, dueDate = '2027-03-31') => {
  const documentId = await document('FACTURE');
  const entryId = await post({
    kind: 'FACTURE',
    amount,
    dueDate,
    reference,
    salesDocumentId: documentId,
  });
  return { entryId, documentId };
};
const allocate = (creditEntryId: string, to: [string, string][]) =>
  work((tx) =>
    ledger.allocate(tx, v, {
      creditEntryId,
      date: '2027-03-10',
      to: to.map(([debitEntryId, amount]) => ({ debitEntryId, amount })),
    }),
  );
/** The first field code of a refusal, else its error code. Null when nothing was refused. */
const code = async (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (error: unknown) => {
      if (!(error instanceof AppError)) throw error;
      return error.details.fields?.[0]?.code ?? error.code;
    },
  );

describe('balance', () => {
  it('follows every entry, and shows the oldest debt that is still open', async () => {
    const late = await invoice('1000.0000', 'F1', '2027-02-10');
    await invoice('500.0000', 'F2', '2027-04-10');
    const payment = await post({ amount: '-1200.0000' });
    expect(await balance()).toMatchObject({ balance: '300.0000', oldestDueDate: '2027-02-10' });
    await allocate(payment, [[late.entryId, '1000.0000']]);
    expect(await balance()).toMatchObject({ balance: '300.0000', oldestDueDate: '2027-04-10' });
  });

  it('adds deliveries and checks to the exposure without making them a debt', async () => {
    await invoice('1000.0000', 'F1');
    await work(async (tx) => {
      await ledger.adjustExposure(tx, v, { ...account(), uninvoicedDeliveries: '250.5000' });
      await ledger.adjustExposure(tx, v, { ...account(), checksInPortfolio: '100.0000' });
      await ledger.adjustExposure(tx, v, { ...account(), checksInPortfolio: '-40.0000' });
    });
    expect(await balance()).toEqual({
      balance: '1000.0000',
      uninvoicedDeliveries: '250.5000',
      checksInPortfolio: '60.0000',
      exposure: '1310.5000',
      oldestDueDate: '2027-03-31',
    });
  });

  it('takes one opening balance per account', async () => {
    const opening = { kind: 'OPENING', amount: '900.0000' } as const;
    const first = await post(opening);
    expect(await code(post(opening))).toBe('resource.already_exists');
    await post({ kind: 'REVERSAL', amount: '-900.0000', reversesId: first });
    await post({ ...opening, amount: '700.0000' });
    expect(await balance()).toMatchObject({ balance: '700.0000' });
  });
});

describe('allocation', () => {
  it('settles debts in part and in full, and tells the owner of each document', async () => {
    const a = await invoice('1000.0000', 'F1');
    const b = await invoice('500.0000', 'F2');
    const paid = await post({ amount: '-1100.0000', reference: 'P1' });
    await allocate(paid, [
      [a.entryId, '1000.0000'],
      [b.entryId, '60.0000'],
    ]);
    expect(await remaining()).toEqual({ F2: '440.0000', P1: '-40.0000' });
    expect(changes).toMatchObject([
      { documentId: a.documentId, amount: '1000.0000', settledTotal: '1000.0000' },
      { documentId: b.documentId, amount: '60.0000', settledTotal: '60.0000' },
    ]);
  });

  it('refuses more than either side has left, and writes nothing', async () => {
    const a = await invoice('100.0000', 'F1');
    const b = await invoice('100.0000', 'F2');
    const paid = await post({ amount: '-150.0000', reference: 'P1' });
    expect(await code(allocate(paid, [[a.entryId, '100.0001']]))).toBe('exceeds_debt');
    expect(
      await code(
        allocate(paid, [
          [a.entryId, '100.0000'],
          [b.entryId, '50.0001'],
        ]),
      ),
    ).toBe('exceeds_credit');
    // The same debt twice counts twice.
    expect(
      await code(
        allocate(paid, [
          [a.entryId, '60.0000'],
          [a.entryId, '60.0000'],
        ]),
      ),
    ).toBe('exceeds_debt');
    expect(await code(allocate(paid, [[a.entryId, '-1.0000']]))).toBe('not_positive');
    expect(await code(allocate(a.entryId, [[b.entryId, '1.0000']]))).toBe('not_a_credit');
    expect(await code(allocate(paid, [[paid, '1.0000']]))).toBe('not_a_debt');
    expect(await remaining()).toEqual({ F1: '100.0000', F2: '100.0000', P1: '-150.0000' });
  });

  it('never settles the invoice of another partner', async () => {
    const mine = await invoice('100.0000', 'F1');
    const other = await partner('CUSTOMER');
    const theirs = await post({ partnerId: other, amount: '-100.0000' });
    expect(await code(allocate(theirs, [[mine.entryId, '100.0000']]))).toBe('not_a_debt');
  });

  it('uses an avoir on an invoice and tells both documents', async () => {
    const a = await invoice('1000.0000', 'F1');
    const avoirId = await document('AVOIR');
    const avoir = await post({ kind: 'AVOIR', amount: '-300.0000', salesDocumentId: avoirId });
    await allocate(avoir, [[a.entryId, '200.0000']]);
    expect(changes).toMatchObject([
      { documentId: a.documentId, settledTotal: '200.0000', paidByPaymentId: null },
      { documentId: avoirId, settledTotal: '200.0000', paidByPaymentId: null },
    ]);
  });
});

describe('a bounced check', () => {
  it('opens its invoices again with their own due dates, once', async () => {
    const a = await invoice('1000.0000', 'F1', '2027-02-10');
    const b = await invoice('500.0000', 'F2', '2027-04-10');
    const paid = await post({ amount: '-1500.0000', reference: 'P1' });
    await allocate(paid, [
      [a.entryId, '1000.0000'],
      [b.entryId, '500.0000'],
    ]);
    expect(await openItems()).toEqual([]);
    changes.length = 0;

    const bounce = {
      kind: 'BOUNCED_CHECK',
      amount: '1500.0000',
      reference: 'P1',
      reversesId: paid,
    } as const;
    await post(bounce);
    expect((await openItems()).map((i) => [i.reference, i.dueDate, i.remaining])).toEqual([
      ['F1', '2027-02-10', '1000.0000'],
      ['F2', '2027-04-10', '500.0000'],
    ]);
    expect(changes).toMatchObject([
      { documentId: a.documentId, amount: '-1000.0000', settledTotal: '0.0000' },
      { documentId: b.documentId, amount: '-500.0000', settledTotal: '0.0000' },
    ]);
    expect(await balance()).toMatchObject({ balance: '1500.0000', oldestDueDate: '2027-02-10' });
    expect(await code(post(bounce))).toBe('resource.invalid_state');
  });
});

describe('payments', () => {
  it('keep the trace of what they had settled', async () => {
    const paymentId = await newId(t);
    const a = await invoice('1000.0000', 'F1');
    // The payment itself belongs to treasury, so the row points to one that is not there.
    const entryId = await newId(t);
    await t.sql(
      `BEGIN; SET LOCAL session_replication_role = replica;
       INSERT INTO partner_ledger_entries (id, tenant_id, dossier_id, partner_id, side, kind, entry_date, amount, payment_id)
       VALUES ('${entryId}', '${v.tenantId}', '${v.dossierId}', '${client}', 'CUSTOMER', 'PAYMENT', '2027-03-05', -400, '${paymentId}');
       COMMIT`,
    );
    await allocate(entryId, [[a.entryId, '400.0000']]);
    const read = () => work((tx) => ledger.paymentEntries(tx, v, { paymentIds: [paymentId] }));
    const settled = {
      counterpartEntryId: a.entryId,
      counterpartDate: '2027-03-01',
      salesDocumentId: a.documentId,
      reference: 'F1',
      amount: '400.0000',
      date: '2027-03-10',
      at: v.now,
    };
    expect(await read()).toMatchObject([
      { entryId, paymentId, remaining: '0.0000', matches: [{ ...settled, released: false }] },
    ]);
    await post({ kind: 'BOUNCED_CHECK', amount: '400.0000', reversesId: entryId });
    const [after] = await read();
    expect(after?.matches).toEqual([{ ...settled, purchaseDocumentId: null, released: true }]);
  });
});

describe('isolation', () => {
  it('keeps the companies and the sides apart', async () => {
    await invoice('100.0000', 'F1');
    await post({ side: 'SUPPLIER', kind: 'ADJUSTMENT', amount: '70.0000' });
    expect(await balance()).toMatchObject({ balance: '100.0000' });
    const mine = v;
    const stranger = await createTenant(t);
    v = { ...v, tenantId: stranger.tenantId, dossierId: stranger.dossierId };
    expect(await balance(client)).toMatchObject({ balance: '0.0000' });
    expect(await openItems(client)).toEqual([]);
    v = mine;
  });
});

describe('directory', () => {
  it('numbers clients and suppliers apart, also when several are created at once', async () => {
    const ids = await Promise.all([...Array(6)].map(() => partner('CUSTOMER')));
    await partner('SUPPLIER');
    const found = await work((tx) => partners.summaries(tx, [client, ...ids]));
    expect(found.map((p) => p.code).sort()).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => `C0000${n}`));
    const [supplier] = await t.sql<{ code: string }>(
      'SELECT code FROM partners WHERE tenant_id = $1 AND is_supplier',
      [v.tenantId],
    );
    expect(supplier?.code).toBe('F00001');
  });

  it('finds a partner by name, code or number, however the number is typed', async () => {
    const { id } = await work((tx) =>
      partners.directory.create(tx, v, 'CUSTOMER', {
        legalName: 'Épicerie El Baraka',
        legalNameAr: 'بقالة البركة',
        nif: '0016 1609 0123 456',
      }),
    );
    const search = (text: string) => work((tx) => partners.search(tx, text, 10));
    for (const text of ['baraka', 'البركة', '00161609', '0016 16', 'c00002']) {
      expect(await search(text), text).toEqual([id]);
    }
  });

  it('refuses to archive a partner that still owes money or has the other role', async () => {
    const archive = (version: number) =>
      code(work((tx) => partners.directory.archive(tx, v, client, version, 'CUSTOMER')));
    const debt = await invoice('10.0000', 'F1');
    expect(await archive(1)).toBe('resource.in_use');
    await allocate(await post({ amount: '-10.0000' }), [[debt.entryId, '10.0000']]);
    await work((tx) => partners.directory.addRole(tx, client, 'SUPPLIER'));
    expect(await archive(1)).toBe('resource.version_conflict');
    expect(await archive(2)).toBe('resource.in_use');
  });

  it('gives the certificate that covers the day', async () => {
    const on = (date: string) => work((tx) => partners.exemptionOn(tx, client, date));
    await work((tx) =>
      partners.directory.addExemption(tx, v, client, {
        certificateNumber: 'F21-77',
        issuedOn: '2027-01-02',
        validFrom: '2027-01-02',
        validTo: '2027-06-30',
      }),
    );
    expect(await on('2027-06-30')).toMatchObject({ certificateNumber: 'F21-77' });
    expect(await on('2027-07-01')).toBeNull();
  });
});
