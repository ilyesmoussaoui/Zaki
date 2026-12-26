import { api, type Envelope } from '@zaki/contracts';
import {
  nextEntry,
  treasuryTransactionPayload,
  type TreasuryTransactionRecord,
} from '@zaki/fiscal-engine';
import { createDeviceKeys, signEnvelope, webCryptoSigner } from '@zaki/sync-protocol';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, ok, type World, type WorldParts } from '../../testing/sales-world.js';
import { fiscalDz } from '../fiscal-dz/index.js';
import { createVanSales } from '../sales-wholesale/index.js';
import { createCashVan, type CashVanDeps } from './index.js';
import { receiveEnvelopes } from './use-cases/receive-envelopes.js';

/**
 * A phone signs what it likes, so a valid signature says who wrote a record, not that the record
 * belongs on this tour.
 */
let w: World;
let deps: CashVanDeps;
beforeAll(async () => {
  w = await createWorld((parts: WorldParts) => {
    deps = {
      ...parts,
      stock: parts.vanStock,
      treasury: parts.treasury.calls,
      sales: createVanSales(parts),
    };
    return [createCashVan(deps)];
  });
});
afterAll(() => w.close());

/** A van on the road, whose phone signs with a real key. */
async function onTheRoad() {
  const c = await w.company();
  const { tenantId, dossierId, userId } = c;
  const signer = await webCryptoSigner(await createDeviceKeys());
  const {
    id: vehicleId,
    warehouse,
    cashbox,
  } = ok(await c.call(api.vehicles.create, { body: { plate: '00123-125-16' } }));
  const nodeId = randomUUID();
  await w.t.insert('sync_nodes', {
    tenant_id: tenantId,
    id: nodeId,
    code: 'V01A',
    name: 'Camion 1',
    kind: 'VAN_DEVICE',
    status: 'ACTIVE',
    public_key: signer.publicKey,
  });
  const chain = await c.validating(async (tx, v) => {
    await fiscalDz.openDeviceSeries(tx, v, {
      nodeId,
      documentType: 'PAYMENT_OUT',
      fiscalYear: 2026,
      seriesCode: 'V01A',
    });
    return w.audit.openDeviceChain(tx, v, nodeId);
  });
  const own = { tenant_id: tenantId, dossier_id: dossierId };
  const driverId = randomUUID();
  await w.t.insert('sales_reps', {
    ...own,
    id: driverId,
    code: 'CH1',
    full_name: 'Chauffeur',
    user_id: userId,
    is_driver: true,
  });
  const tourId = randomUUID();
  await w.t.insert('van_tours', {
    ...own,
    id: tourId,
    number: 'T-2026-00001',
    vehicle_id: vehicleId,
    driver_id: driverId,
    node_id: nodeId,
    tour_date: '2026-06-15',
    status: 'OPEN',
  });
  const categoryId = randomUUID();
  await w.t.insert('expense_categories', {
    tenant_id: tenantId,
    id: categoryId,
    code: 'CARB',
    name_fr: 'Carburant',
    name_ar: 'وقود',
    gl_account_code: '6066',
  });
  const office = randomUUID();
  await w.t.insert('treasury_accounts', {
    ...own,
    id: office,
    code: 'CAISSE',
    name: 'Caisse du dépôt',
    kind: 'CASHBOX',
    currency_code: 'DZD',
  });
  await w.t.sql(`UPDATE treasury_accounts SET allow_negative = true WHERE tenant_id = $1`, [
    tenantId,
  ]);
  const { code, version, contentSha256 } = await c.read((tx) =>
    fiscalDz.rulesetOn(tx, '2026-06-15'),
  );

  let head = { chainId: chain.chainId, sequenceNo: '0', recordHash: chain.genesisHash };
  let nodeSeq = 0;
  const now = w.clock.now;

  /** Signs an action as this phone would and sends it. */
  async function send(type: string, payload: Record<string, unknown>, money?: MoneyRecord) {
    const records: Omit<Envelope['records'][number], 'signature'>[] = [];
    if (money) {
      const entry = nextEntry(head, {
        recordType: 'treasury_transaction',
        recordId: money.id,
        occurredAt: money.occurredAt,
        payload: treasuryTransactionPayload(money),
      });
      records.push({
        ...entry,
        recordType: 'treasury_transaction',
        documentNumber: money.payment?.number ?? null,
      });
    }
    const envelope = await signEnvelope(
      { tenantId, nodeId },
      {
        protocol: '1',
        nodeSeq: String(nodeSeq + 1),
        type,
        createdAt: now.toISOString(),
        // Canonical JSON has no numbers: whole ones travel as text.
        payload: JSON.parse(
          JSON.stringify({ tourId, ...payload }, (_, value: unknown) =>
            typeof value === 'number' ? String(value) : value,
          ),
        ) as Record<string, unknown>,
        records,
      },
      signer,
    );
    const receipt = await receiveEnvelopes(
      deps,
      {
        tenantId,
        device: { tenantId, nodeId, code: 'V01A' } as never,
        now,
        requestId: randomUUID(),
        entitlements: c.context().entitlements,
      },
      [envelope],
    );
    if (receipt.status !== 'QUARANTINED') {
      nodeSeq += 1;
      const [last] = records.slice(-1);
      if (last) {
        head = { ...head, sequenceNo: last.sequenceNo, recordHash: last.recordHash };
      }
    }
    return receipt;
  }

  const fuel = (over: Partial<TreasuryTransactionRecord> = {}): MoneyRecord => ({
    id: randomUUID(),
    tenantId,
    dossierId,
    account: { id: cashbox.id, code: cashbox.code },
    kind: 'EXPENSE',
    direction: 'OUT',
    method: 'CASH',
    amount: '1500.0000',
    balanceAfter: '-1500.0000',
    transactionDate: '2026-06-15',
    occurredAt: now.toISOString(),
    reference: null,
    label: 'Gasoil',
    payment: {
      id: randomUUID(),
      number: 'DEP-V01A-2026-000001',
      date: '2026-06-15',
      partnerId: null,
      expenseId: randomUUID(),
      groupId: null,
      refundOfId: null,
      amount: '1500.0000',
      stampBase: '0.0000',
      stampTranches: 0,
      stampRate: '0.0000',
      stampDutyBeforeCap: '0.0000',
      stampDuty: '0.0000',
      stampCredit: '0.0000',
      cashLimitReason: null,
    },
    allocations: [],
    instrument: null,
    stampDuty: '0.0000',
    transferGroupId: null,
    reversesId: null,
    ruleset: { code, version, contentSha256 },
    userId,
    ...over,
  });
  const spend = (record: MoneyRecord) =>
    send('van.expense.v1', { transaction: record, categoryId }, record);
  const movements = () =>
    c.read((tx) => tx.treasuryTransaction.findMany({ select: { accountId: true } }));
  return { ...c, tourId, nodeId, warehouse, cashbox, office, send, spend, fuel, movements };
}
type MoneyRecord = TreasuryTransactionRecord;

describe('records of a phone that do not belong to its tour', () => {
  it('books an expense in the drawer of the van', async () => {
    const van = await onTheRoad();
    const receipt = await van.spend(van.fuel());
    expect(receipt).toMatchObject({ status: 'OK', acknowledged: '1' });
    expect(await van.movements()).toEqual([{ accountId: van.cashbox.id }]);
  });

  it.each([
    ['takes money from the office', 'office'],
    ['turns an expense into income', { direction: 'IN' as const, balanceAfter: '1500.0000' }],
    ['passes a cash difference off as an expense', { kind: 'CASH_DIFFERENCE' }],
  ])('stops a phone that %s', async (_, over) => {
    const van = await onTheRoad();
    const record = van.fuel(
      over === 'office' ? { account: { id: van.office, code: 'CAISSE' } } : (over as object),
    );
    expect(await van.spend(record)).toMatchObject({ status: 'QUARANTINED', acknowledged: '0' });
    expect(await van.movements()).toEqual([]);
  });

  it.each(['RETURNED', 'RECONCILED'])('adds nothing to a tour that is %s', async (status) => {
    const van = await onTheRoad();
    await w.t.sql(`UPDATE van_tours SET status = $1 WHERE id = $2`, [status, van.tourId]);
    expect(await van.spend(van.fuel())).toMatchObject({ status: 'QUARANTINED' });
    expect(await van.movements()).toEqual([]);
  });
});
