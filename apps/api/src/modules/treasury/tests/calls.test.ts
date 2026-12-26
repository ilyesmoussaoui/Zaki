import { api } from '@zaki/contracts';
import {
  canonicalize,
  nextEntry,
  treasuryTransactionPayload,
  type TreasuryTransactionRecord,
} from '@zaki/fiscal-engine';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dossierContext, newId } from '../../../testing/index.js';
import { fiscalDz } from '../../fiscal-dz/index.js';
import type { PaymentPart } from '../../sales-wholesale/index.js';
import { transactionSerializer, type VanDetails } from '../index.js';
import { createWorld, type World } from './harness.js';

let w: World;
let cash: string;
let client: string;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(() => w.close());
beforeEach(async () => {
  await w.reset();
  cash = (await w.account('CASHBOX', 'CAISSE')).id;
  client = await w.partner('CUSTOMER');
});

describe('collecting at the counter', () => {
  const parts = (): PaymentPart[] => [
    { mode: 'CASH', accountId: cash, amount: { kind: 'DEBT', value: '4000' }, reference: null },
    {
      mode: 'CHECK',
      accountId: cash,
      amount: { kind: 'DEBT', value: '7000' },
      reference: null,
      instrument: {
        number: '55',
        bankName: 'BEA',
        drawerName: null,
        drawerRib: null,
        scanFileId: null,
        issuedOn: '2027-03-10',
        dueDate: '2027-03-20',
      },
    },
  ];

  it('charges what it quoted, and settles that document only', async () => {
    await w.invoice('CUSTOMER', client, '900', 'OLD', '2027-01-01');
    const sale = await w.invoice('CUSTOMER', client, '10000', 'NEW');
    const { calls } = w.treasury;
    const quote = await w.validate((tx, v) => calls.quoteStamp(tx, v, parts()));
    const { receipts } = await w.validate((tx, v) =>
      calls.collect(tx, v, {
        partnerId: client,
        salesDocumentId: sale.documentId,
        debitEntryId: sale.entryId,
        parts: parts(),
      }),
    );
    expect(receipts).toMatchObject(quote);
    expect(quote.map((q) => q.stampDuty)).toEqual(['40.0000', '0.0000']);
    // 1,000 more than the invoice stays as an advance. The older invoice is not touched.
    expect(await w.owed(client)).toEqual({ OLD: '900.0000' });
    expect((await w.openItems(client)).unallocatedCredit).toBe('1000.0000');
    expect((await w.exposure(client)).checksInPortfolio).toBe('7000.0000');
    await w.verifyBooks();
  });

  it('keeps the money of a delivery note as an advance', async () => {
    const { documentId } = await w.invoice('CUSTOMER', client, '4000', 'F1');
    await w.validate((tx, v) =>
      w.treasury.calls.collect(tx, v, {
        partnerId: client,
        salesDocumentId: documentId,
        debitEntryId: null,
        parts: parts().slice(0, 1),
      }),
    );
    expect(await w.owed(client)).toEqual({ F1: '4000.0000' });
  });
});

describe('a van', () => {
  /** An enrolled phone with its cashbox, its chain and its receipt numbers. */
  async function enrol() {
    const { tenantId, dossierId } = w.current();
    const owner = { tenant_id: tenantId, dossier_id: dossierId };
    const nodeId = await newId(w.t);
    await w.t.insert('sync_nodes', {
      tenant_id: tenantId,
      id: nodeId,
      code: 'V03',
      name: 'Van 3',
      kind: 'VAN_DEVICE',
      status: 'ACTIVE',
      public_key: 'van',
    });
    const cashbox = await newId(w.t);
    await w.t.insert('treasury_accounts', {
      ...owner,
      id: cashbox,
      code: 'VAN3',
      name: 'Caisse camion 3',
      kind: 'VAN_CASHBOX',
      currency_code: 'DZD',
    });
    return w.validate(async (tx, v) => {
      const chain = await w.auditIsca.openDeviceChain(tx, v, nodeId);
      await fiscalDz.openDeviceSeries(tx, v, {
        nodeId,
        documentType: 'PAYMENT_RECEIPT',
        fiscalYear: 2027,
        seriesCode: 'V03',
      });
      const portfolio = await w.treasury.calls.ensureCheckPortfolio(tx, v);
      const ruleset = await fiscalDz.rulesetOn(tx, v.fiscalDate);
      return { nodeId, cashbox, chain, portfolio, ruleset };
    });
  }
  type Van = Awaited<ReturnType<typeof enrol>>;
  const NO_DETAILS = { salesRepId: null, settles: [], check: null, expense: null };

  function receipt(van: Van, ids: { id: string; paymentId: string }, over: object) {
    const { tenantId, dossierId, userId } = w.current();
    const { code, version, contentSha256 } = van.ruleset;
    const record: TreasuryTransactionRecord = {
      id: ids.id,
      tenantId,
      dossierId,
      account: { id: van.cashbox, code: 'VAN3' },
      kind: 'CUSTOMER_RECEIPT',
      direction: 'IN',
      method: 'CASH',
      amount: '2020.0000',
      balanceAfter: '2020.0000',
      transactionDate: '2027-03-10',
      occurredAt: '2027-03-10T10:00:00.000Z',
      reference: null,
      label: 'Encaissement tournée',
      payment: {
        id: ids.paymentId,
        number: 'REC-V03-2027-000001',
        date: '2027-03-10',
        partnerId: client,
        expenseId: null,
        groupId: null,
        refundOfId: null,
        amount: '2000.0000',
        stampBase: '2000.0000',
        stampTranches: 20,
        stampRate: '1.0000',
        stampDutyBeforeCap: '20.0000',
        stampDuty: '20.0000',
        stampCredit: '0.0000',
        cashLimitReason: null,
      },
      allocations: [],
      instrument: null,
      stampDuty: '20.0000',
      transferGroupId: null,
      reversesId: null,
      ruleset: { code, version, contentSha256 },
      userId,
      ...over,
    };
    return record;
  }

  /** What the synchronisation does with one record: chain entry first, then the business rows. */
  async function send(
    van: Van,
    previous: { sequenceNo: string; recordHash: string },
    record: TreasuryTransactionRecord,
    details: Omit<VanDetails, 'tourId'>,
  ) {
    const entry = nextEntry(
      { chainId: van.chain.chainId, ...previous },
      {
        recordType: 'treasury_transaction',
        recordId: record.id,
        occurredAt: record.occurredAt,
        payload: treasuryTransactionPayload(record),
      },
    );
    const { anomalies } = await w.validate(async (tx, office) => {
      const ctx = { ...dossierContext(w.current(), office.now), userId: record.userId };
      const at = new Date(record.occurredAt);
      const device = await w.auditIsca.deviceScope(tx, ctx, van.nodeId, at);
      const link = {
        ...entry,
        documentNumber: record.payment?.number ?? null,
        signature: 'signed',
      };
      const stamp = await w.auditIsca.importEntry(tx, device, link);
      return w.treasury.calls.importTransaction(tx, device, record, stamp, {
        ...details,
        tourId,
      });
    });
    const payloads = await w.db.withTenant(w.current(), (tx) =>
      transactionSerializer.payloads(tx, [record.id]),
    );
    expect(canonicalize(payloads.get(record.id)!)).toBe(entry.canonicalText);
    return { anomalies, entry };
  }
  let tourId: string;
  async function openTour(van: Van) {
    const { tenantId, dossierId, userId } = w.current();
    const owner = { tenant_id: tenantId, dossier_id: dossierId };
    const [warehouse, vehicle, rep] = [await newId(w.t), await newId(w.t), await newId(w.t)];
    await w.t.insert('warehouses', {
      ...owner,
      id: warehouse,
      code: 'V3',
      name: 'V3',
      kind: 'VAN',
    });
    await w.t.insert('vehicles', {
      ...owner,
      id: vehicle,
      plate: '00123-125-16',
      warehouse_id: warehouse,
      cashbox_id: van.cashbox,
    });
    await w.t.insert('sales_reps', {
      ...owner,
      id: rep,
      code: 'R1',
      full_name: 'R',
      user_id: userId,
    });
    tourId = await newId(w.t);
    await w.t.insert('van_tours', {
      ...owner,
      id: tourId,
      number: 'T-1',
      vehicle_id: vehicle,
      driver_id: rep,
      tour_date: '2027-03-10',
    });
  }

  it('brings in its cash and its checks with the same hash, and reports what does not fit', async () => {
    const bill = await w.invoice('CUSTOMER', client, '5000', 'F1');
    const van = await enrol();
    await openTour(van);
    const settles = [{ salesDocumentId: bill.documentId, amount: '2000' }];
    const cashIds = { id: await newId(w.t), paymentId: await newId(w.t) };
    const first = await send(
      van,
      { sequenceNo: '0', recordHash: van.chain.genesisHash },
      receipt(van, cashIds, {}),
      { ...NO_DETAILS, number: { seriesCode: 'V03', value: 1n }, settles },
    );
    expect(first.anomalies).toEqual([]);
    expect(await w.owed(client)).toEqual({ F1: '3000.0000' });
    expect(await w.balanceOf(van.cashbox)).toBe('2020.0000');

    const checkIds = { id: await newId(w.t), paymentId: await newId(w.t) };
    const cashOne = receipt(van, checkIds, {});
    const check = {
      ...cashOne,
      account: van.portfolio,
      method: 'CHECK',
      amount: '4000.0000',
      balanceAfter: null,
      stampDuty: '0.0000',
      reference: '888',
      payment: cashOne.payment && {
        ...cashOne.payment,
        number: 'REC-V03-2027-000002',
        amount: '4000.0000',
        stampBase: '4000.0000',
        stampTranches: 0,
        stampRate: '0.0000',
        stampDutyBeforeCap: '0.0000',
        stampDuty: '0.0000',
      },
      instrument: {
        id: await newId(w.t),
        kind: 'CHEQUE',
        number: '888',
        bankName: 'BADR',
        dueDate: '2027-03-30',
      },
    };
    const second = await send(van, first.entry, check, {
      ...NO_DETAILS,
      number: { seriesCode: 'V03', value: 2n },
      settles: [{ salesDocumentId: bill.documentId, amount: '4000' }],
      check: { issuedOn: '2027-03-10', drawerName: null, drawerRib: null },
    });
    expect(second.anomalies).toEqual([{ code: 'PARTLY_UNALLOCATED', amount: '1000.0000' }]);
    expect(await w.balanceOf(van.portfolio.id)).toBe('4000.0000');
    expect((await w.exposure(client)).checksInPortfolio).toBe('4000.0000');
    const { items } = await w.ok(api.checks.list);
    expect(items.map((i) => [i.number, i.status])).toEqual([['888', 'RECU']]);

    // Less than a dinar cannot be counted. More than the balance is money nobody told us about.
    const count = (counted: string, accountId = van.cashbox) =>
      w.validate((tx, v) =>
        w.treasury.calls.recordCount(tx, v, {
          accountId,
          counted,
          reference: 'T-1',
          label: 'de caisse de la tournée T-1',
        }),
      );
    expect(await count('2020')).toEqual({ difference: '0.0000', isRounding: true });
    expect(await count('2020.4')).toEqual({ difference: '0.4000', isRounding: true });
    expect(await count('2500')).toEqual({ difference: '479.6000', isRounding: false });
    expect(await count('2020')).toEqual({ difference: '-480.0000', isRounding: false });
    // A cashbox of the office has its closing for that.
    await expect(count('10', cash)).rejects.toMatchObject({ code: 'request.invalid' });
    const written = await w.t.sql<{ direction: string; amount: string; label: string }>(
      `SELECT direction, amount, label FROM treasury_transactions
        WHERE kind = 'CASH_DIFFERENCE' ORDER BY sequence_no`,
    );
    expect(written).toEqual([
      { direction: 'IN', amount: '0.4000', label: 'Arrondi de caisse de la tournée T-1' },
      { direction: 'IN', amount: '479.6000', label: 'Écart de caisse de la tournée T-1' },
      { direction: 'OUT', amount: '480.0000', label: 'Écart de caisse de la tournée T-1' },
    ]);

    // Back at the depot, the driver hands in the cash.
    await w.validate((tx, v) =>
      w.treasury.calls.moveCash(tx, v, {
        fromAccountId: van.cashbox,
        toAccountId: cash,
        amount: '2020',
        reference: 'T-1',
        label: 'Versement tournée',
      }),
    );
    expect([await w.balanceOf(van.cashbox), await w.balanceOf(cash)]).toEqual([
      '0.0000',
      '2020.0000',
    ]);
  });
});
