import { api } from '@zaki/contracts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { customFieldsToPrint } from '../../custom-fields/values.js';
import { createWorld, ok, type World } from '../../../testing/sales-world.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

it('carries customer-defined fields from draft to invoice, and freezes what is printed', async () => {
  const c = await w.company({ flags: { enable_custom_fields: true } });
  const define = async (entity: string, labelFr: string, more = {}) =>
    ok(
      await c.call(api.customFields.create, {
        body: { entity, type: 'TEXT', labelFr, labelAr: labelFr, showOnPrint: true, ...more },
      }),
    );
  const zone = await define('PARTNER', 'Zone');
  const site = await define('SALES_DOCUMENT', 'Chantier', { isRequired: true });
  const water = await c.product();
  const client = await c.client({ customFields: { [zone.key]: 'Est' } });
  expect(client.customFields).toEqual({ [zone.key]: 'Est' });

  const lines = [{ productId: water.id, quantity: '1' }];
  const empty = await c.draft('BL', client.id, lines);
  expect((await c.validate(empty)).problem.fields).toMatchObject([
    { path: `customFields.${site.key}` },
  ]);
  const customFields = { [site.key]: 'Oran Est' };
  const draft = await c.draft('BL', client.id, lines, { customFields });
  const delivery = ok(await c.validate(draft)).document;
  const invoice = ok(
    await c.call(api.salesDocuments.convert, {
      params: { id: delivery.id },
      body: { to: 'FACTURE' },
    }),
  );
  expect(invoice.customFields).toEqual(customFields);
  const validated = ok(await c.validate(invoice)).document;
  expect(validated.customFields).toEqual(customFields);

  ok(
    await c.call(api.clients.update, {
      params: { id: client.id },
      body: { version: client.version, customFields: { [zone.key]: 'Ouest' } },
    }),
  );
  const printed = await c.read(async (tx) => {
    const row = await tx.salesDocument.findFirstOrThrow({ where: { id: validated.id } });
    return customFieldsToPrint(tx, c.context(), row.customFields, 'fr');
  });
  expect(printed.document.map((field) => field.value)).toEqual(['Est', 'Oran Est']);
});

it('refuses the fields when the feature is closed', async () => {
  const c = await w.company();
  const answer = await c.call(api.clients.create, {
    body: { legalName: 'Client', customFields: { zone: 'Est' } },
  });
  expect(answer.status).toBe(400);
});
