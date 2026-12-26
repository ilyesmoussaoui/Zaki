import { api } from '@zaki/contracts';
import {
  canonicalize,
  nextEntry,
  salesDocumentPayload,
  type SalesDocumentRecord,
} from '@zaki/fiscal-engine';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fiscalDz } from '../../fiscal-dz/index.js';
import { createVanSales, salesDocumentSerializer } from '../index.js';
import { findDocuments } from '../repository/documents.js';
import { createWorld, ok, type Company, type World } from '../../../testing/sales-world.js';
import { recordOf } from '../use-cases/record.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

/** A van with its own chain and its own number series. */
async function enrol(c: Company) {
  const { id: nodeId } = await w.t.insert('sync_nodes', {
    tenant_id: c.tenantId,
    id: randomUUID(),
    code: 'V03',
    name: 'Camion 3',
    kind: 'VAN_DEVICE',
    status: 'ACTIVE',
    public_key: 'none',
  });
  return c.validating(async (tx, v) => {
    const chain = await w.audit.openDeviceChain(tx, v, String(nodeId));
    const open = async (documentType: 'BL' | 'FACTURE') =>
      (
        await fiscalDz.openDeviceSeries(tx, v, {
          nodeId: String(nodeId),
          documentType,
          fiscalYear: 2026,
          seriesCode: 'V03',
        })
      ).seriesId;
    const series = { BL: await open('BL'), FACTURE: await open('FACTURE') };
    return {
      nodeId: String(nodeId),
      series,
      head: { chainId: chain.chainId, sequenceNo: '0', recordHash: chain.genesisHash },
    };
  });
}
type Van = Awaited<ReturnType<typeof enrol>>;

/** The sale a van would make: the same paper as an office one, under its own number. */
async function sell(
  c: Company,
  van: Van,
  type: 'BL' | 'FACTURE',
  clientId: string,
  productId: string,
): Promise<SalesDocumentRecord> {
  const model = ok(
    await c.validate(await c.draft(type, clientId, [{ productId, quantity: '10' }])),
  ).document;
  const [row] = await c.read((tx) => findDocuments(tx, c.dossierId, [model.id]));
  if (!row) throw new Error('The model sale is missing');
  const office = recordOf(row);
  return {
    ...office,
    id: randomUUID(),
    channel: 'VAN',
    seriesId: van.series[type],
    numberValue: '1',
    number: `${type === 'BL' ? 'BL' : 'FAC'}-V03-2026-000001`,
    lines: office.lines.map((line) => ({ ...line, id: randomUUID() })),
  };
}

/** What the synchronisation does with one sale: the chain entry first, then the document. */
async function send(c: Company, van: Van, record: SalesDocumentRecord) {
  const entry = nextEntry(van.head, {
    recordType: 'sales_document',
    recordId: record.id,
    occurredAt: record.validatedAt,
    payload: salesDocumentPayload(record),
  });
  const { anomalies } = await c.validating(async (tx, office) => {
    const at = new Date(record.validatedAt);
    const device = await w.audit.deviceScope(tx, office, van.nodeId, at);
    const link = { ...entry, documentNumber: record.number, signature: 'signed' };
    const stamp = await w.audit.importEntry(tx, device, link);
    return createVanSales(w.deps).importValidated(tx, device, record, stamp);
  });
  const stored = await c.read((tx) => salesDocumentSerializer.payloads(tx, [record.id]));
  return { anomalies, isSame: canonicalize(stored.get(record.id) ?? null) === entry.canonicalText };
}

describe('sales made on a van', () => {
  it('saves a Facture as it was hashed, with its debt, tax and quota', async () => {
    const c = await w.company();
    const [van, client, water] = [await enrol(c), await c.client(), await c.product()];
    const record = await sell(c, van, 'FACTURE', client.id, water.id);
    expect(w.invoicesOf(c.tenantId)).toBe(1);
    expect(await send(c, van, record)).toEqual({ anomalies: [], isSame: true });
    expect(w.invoicesOf(c.tenantId)).toBe(2);

    const params = { id: record.id };
    const document = ok(await c.call(api.salesDocuments.get, { params }));
    expect(document).toMatchObject({ status: 'VALIDATED', number: 'FAC-V03-2026-000001' });
    const exposure = await c.call(api.clients.exposure, { params: { id: client.id } });
    expect(ok(exposure)).toMatchObject({ balance: '2380.0000', uninvoiced: '0.0000' });
    const taxes = await c.read((tx) => tx.taxEntry.findMany({ where: { sourceId: record.id } }));
    expect(taxes.map((entry) => entry.taxAmount.toFixed(2))).toEqual(['190.00']);

    // Only the goods movement, which comes next, knows the cost.
    const [line] = record.lines;
    expect(document.marginTotal).toBeNull();
    await c.validating((tx, v) =>
      createVanSales(w.deps).recordCosts(tx, v, {
        salesDocumentId: record.id,
        lines: [{ salesLineId: line?.id ?? '', unitCost: '60.0000' }],
      }),
    );
    expect(ok(await c.call(api.salesDocuments.get, { params })).marginTotal).toBe('400.0000');
  });

  it('accepts a BL above the limit or to a blocked client, and reports it', async () => {
    const c = await w.company({ flags: { hard_block_credit_limit: true } });
    const [van, water] = [await enrol(c), await c.product()];
    const client = await c.client({ creditLimit: '1200' });
    const record = await sell(c, van, 'BL', client.id, water.id);
    await w.t.sql(
      `UPDATE customer_accounts SET is_blocked = true, blocked_reason = 'Litige'
        WHERE partner_id = $1`,
      [client.id],
    );
    expect(await send(c, van, record)).toEqual({
      isSame: true,
      anomalies: [
        { code: 'CLIENT_BLOCKED', reason: 'Litige' },
        { code: 'CREDIT_LIMIT_EXCEEDED', limit: '1200.0000', exposure: '2380.0000' },
      ],
    });
  });

  it('gives the office invoice of a van BL the cost that stock found later', async () => {
    const c = await w.company();
    const [van, client, water] = [await enrol(c), await c.client(), await c.product()];
    const record = await sell(c, van, 'BL', client.id, water.id);
    await send(c, van, record);
    const [line] = record.lines;
    if (!line) throw new Error('The van sold nothing');
    await c.validating((tx, v) =>
      w.inventory.issueSale(tx, v, {
        salesDocumentId: record.id,
        date: record.issueDate,
        lines: [
          {
            salesLineId: line.id,
            productId: water.id,
            warehouseId: c.depotId,
            quantity: '10.0000',
            packagingId: null,
            packagingQuantity: null,
            reservedLineId: null,
          },
        ],
      }),
    );
    // Dearer goods came in since. The draft must not use their average.
    await w.t.sql(`UPDATE product_costs SET pmp = 90 WHERE product_id = $1`, [water.id]);
    const invoice = ok(
      await c.call(api.salesDocuments.convert, {
        params: { id: record.id },
        body: { to: 'FACTURE' },
      }),
    );
    expect(invoice).toMatchObject({ marginTotal: '400.0000', lines: [{ unitCost: '60.0000' }] });
    expect(ok(await c.validate(invoice)).document.marginTotal).toBe('400.0000');
  });

  it('refuses a number that is not the next one of the van', async () => {
    const c = await w.company();
    const [van, client, water] = [await enrol(c), await c.client(), await c.product()];
    const record = await sell(c, van, 'BL', client.id, water.id);
    const skipped = { ...record, numberValue: '2', number: 'BL-V03-2026-000002' };
    await expect(send(c, van, skipped)).rejects.toThrow();
  });
});
