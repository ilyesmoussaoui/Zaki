import { api } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, ok, type World } from '../testing/world.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());

const SELLER = [
  'sales.client.read',
  'sales.document.read',
  'sales.document.draft',
  'sales.document.validate',
] as const;

describe('the credit limit', () => {
  it('only warns by default', async () => {
    const c = await w.company();
    const client = await c.client({ creditLimit: '1000' });
    const water = await c.product();
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '10' }]);
    expect(draft.credit).toMatchObject({ isExceeded: true, policy: 'WARN' });
    expect((await c.validate(draft)).status).toBe(200);
  });

  it('blocks with the flag, until a supervisor types a PIN for these figures', async () => {
    const c = await w.company({ flags: { hard_block_credit_limit: true } });
    const client = await c.client({ creditLimit: '2000' });
    const water = await c.product();
    const seller = await c.person(SELLER);
    const sell = (quantity: string) =>
      c.draft('BL', client.id, [{ productId: water.id, quantity }]);

    ok(await c.validate(await sell('10'), {}, seller));
    const draft = await sell('10');
    const refusal = await c.validate(draft, {}, seller);
    expect(refusal.problem).toMatchObject({
      code: 'sales.credit_limit_exceeded',
      params: { limit: '2000.0000', exposureAfter: '2380.0000' },
      approvable: 'sales.credit_limit.override',
    });

    const old = await c.approve(refusal, draft.id, seller.userId);
    ok(await c.validate(await sell('1'), {}, seller));
    const stale = await c.validate(draft, { approvals: [old] }, seller);
    expect(stale.problem.code).toBe('sales.credit_limit_exceeded');

    const pin = await c.approve(stale, draft.id, seller.userId);
    ok(await c.validate(draft, { approvals: [old, pin] }, seller));
    const row = await c.read((tx) =>
      tx.salesDocument.findFirstOrThrow({ where: { id: draft.id } }),
    );
    expect(row.creditOverrideById).toBe(c.userId);
    // An approval is used once.
    const other = await sell('10');
    const again = await c.validate(other, { approvals: [pin] }, seller);
    expect(again.problem.code).toBe('sales.credit_limit_exceeded');
  });

  it('lets the invoice of goods already delivered through', async () => {
    const c = await w.company({ flags: { hard_block_credit_limit: true } });
    const client = await c.client({ creditLimit: '1190' });
    const water = await c.product();
    const seller = await c.person(SELLER);
    const bl = ok(
      await c.validate(await c.draft('BL', client.id, [{ productId: water.id, quantity: '10' }])),
    ).document;
    const facture = ok(
      await seller.call(api.salesDocuments.convert, {
        params: { id: bl.id },
        body: { to: 'FACTURE' },
      }),
    );
    ok(await c.validate(facture, {}, seller));
  });

  it('lets only one of two sales use the last of the credit', async () => {
    const c = await w.company({ flags: { hard_block_credit_limit: true } });
    const client = await c.client({ creditLimit: '1500' });
    const water = await c.product();
    const seller = await c.person(SELLER);
    const lines = [{ productId: water.id, quantity: '10' }];
    const [a, b] = [await c.draft('BL', client.id, lines), await c.draft('BL', client.id, lines)];
    const answers = await Promise.all([c.validate(a, {}, seller), c.validate(b, {}, seller)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
  });

  it('refuses a blocked client, whoever asks', async () => {
    const c = await w.company();
    const client = await c.client();
    const water = await c.product();
    ok(
      await c.call(api.clients.block, {
        params: { id: client.id },
        body: { version: client.version, reason: 'Chèque impayé' },
      }),
    );
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '1' }]);
    expect(draft.blockers).toEqual(['CLIENT_BLOCKED']);
    expect((await c.validate(draft)).problem.code).toBe('sales.client_blocked');
  });

  it('stops a client whose invoices are too late', async () => {
    const c = await w.company();
    const client = await c.client({ maxOverdueDays: 10 });
    const water = await c.product();
    const seller = await c.person(SELLER);
    const lines = [{ productId: water.id, quantity: '1' }];
    ok(await c.validate(await c.draft('FACTURE', client.id, lines, { dueDate: '2026-06-20' })));
    const before = w.clock.now;
    w.clock.now = new Date('2026-07-05T09:00:00.000Z');
    const draft = await c.draft('BL', client.id, lines);
    const late = await c.validate(draft, {}, seller);
    w.clock.now = before;
    expect(late.problem).toMatchObject({
      code: 'sales.client_overdue',
      params: { days: '15', maxDays: '10' },
    });
  });
});

describe('prices', () => {
  it('asks a supervisor once for every changed line, and leaves the tariff alone', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const seller = await c.person(SELLER);
    const draft = await c.draft('FACTURE', client.id, [
      { productId: water.id, quantity: '5' },
      { productId: water.id, quantity: '5', unitPriceHt: '90' },
      { productId: water.id, quantity: '5', discountRate: '5' },
    ]);
    const refusal = await c.validate(draft, {}, seller);
    expect(refusal.problem).toMatchObject({
      code: 'sales.price_override',
      params: { lineNo: '2', unitPriceHt: '90.0000', resolvedPriceHt: '100.0000', lines: '2,3' },
      approvable: 'sales.price.override',
    });
    const pin = await c.approve(refusal, draft.id, seller.userId);
    ok(await c.validate(draft, { approvals: [pin] }, seller));
  });

  it('counts a discount on the whole document and hand-given goods as a lower price', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const seller = await c.person(SELLER);
    const line = { productId: water.id, quantity: '5' };
    for (const draft of [
      await c.draft('FACTURE', client.id, [line], { globalDiscountRate: '2' }),
      await c.draft('FACTURE', client.id, [line, { ...line, isFreeGoods: true }]),
    ]) {
      const answer = await c.validate(draft, {}, seller);
      expect(answer.problem.code).toBe('sales.price_override');
    }
  });

  it('keeps the price agreed on the Devis when the tariff goes up', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const seller = await c.person(SELLER);
    const quote = await c.draft('DEVIS', client.id, [{ productId: water.id, quantity: '5' }]);
    const devis = ok(await c.validate(quote)).document;
    await c.setPrice(water.id, water.packagingId, '130.0000');
    const facture = ok(
      await seller.call(api.salesDocuments.convert, {
        params: { id: devis.id },
        body: { to: 'FACTURE' },
      }),
    );
    expect(facture.lines[0]?.unitPriceHt).toBe('100.0000');
    ok(await c.validate(facture, {}, seller));
  });

  it('refuses a total that is not the one on the screen', async () => {
    const c = await w.company();
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '1' }]);
    const answer = await c.validate(draft, { body: { expectedTotalTtc: '118.0000' } });
    expect(answer.problem).toMatchObject({
      code: 'sales.total_changed',
      params: { expected: '118.0000', actual: '119.0000' },
    });
  });
});

describe('the margin', () => {
  it('is protected with the flag, and hidden from those who may not see costs', async () => {
    const c = await w.company({ flags: { enforce_pmp_min_margin: true } });
    const client = await c.client();
    const water = await c.product({ price: '65', minMarginRate: '10' });
    const seller = await c.person(SELLER);
    const draft = ok(
      await seller.call(api.salesDocuments.create, {
        body: {
          type: 'FACTURE',
          clientId: client.id,
          lines: [{ productId: water.id, quantity: '1' }],
        },
      }),
    );
    expect(draft).not.toHaveProperty('costTotal');
    expect(draft.lines[0]).not.toHaveProperty('unitCost');
    expect(draft.lines[0]?.warnings).toEqual(['MARGIN_BELOW_MINIMUM']);
    const refusal = await c.validate(draft, {}, seller);
    expect(refusal.problem).toMatchObject({
      code: 'sales.margin_below_minimum',
      params: { lineNo: '1', marginRate: '8.3333', minimum: '10.0000' },
      approvable: 'sales.margin.override',
    });
    const pin = await c.approve(refusal, draft.id, seller.userId);
    ok(await c.validate(draft, { approvals: [pin] }, seller));
  });
});

describe('who and what a document needs', () => {
  it('names the missing legal facts of the client', async () => {
    const c = await w.company();
    const client = await c.client({ nif: null, address: null });
    const water = await c.product();
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '1' }]);
    expect(draft.blockers).toEqual(['CLIENT_IDENTITY_INCOMPLETE']);
    expect((await c.validate(draft)).problem).toMatchObject({
      code: 'sales.client_identity_incomplete',
      params: { missing: 'address,nif' },
    });
    // A quote binds nobody yet.
    ok(
      await c.validate(await c.draft('DEVIS', client.id, [{ productId: water.id, quantity: '1' }])),
    );
  });

  it('wants the RC and the NIF checked when the company chose so', async () => {
    const c = await w.company({ flags: { require_client_rc_nif_verified: true } });
    const client = await c.client();
    const water = await c.product();
    const draft = await c.draft('FACTURE', client.id, [{ productId: water.id, quantity: '1' }]);
    expect((await c.validate(draft)).problem.code).toBe('sales.client_unverified');
    for (const [kind, checkedValue] of [
      ['RC', client.rc],
      ['NIF', client.nif],
    ]) {
      ok(
        await c.call(api.clients.verify, {
          params: { id: client.id },
          body: { kind, checkedValue, status: 'VERIFIED', method: 'sidjilcom.cnrc.dz' },
        }),
      );
    }
    ok(await c.validate(draft));
  });

  it('sells without TVA only with a certificate valid that day', async () => {
    const c = await w.company();
    const client = await c.client();
    const water = await c.product();
    const draft = await c.draft('FACTURE', client.id, [
      { productId: water.id, quantity: '10', tvaCode: 'FRANCHISE' },
    ]);
    expect(draft.totals.tva).toBe('0.0000');
    expect((await c.validate(draft)).problem.code).toBe('sales.tax_exemption_missing');
    ok(
      await c.call(api.clients.addTaxExemption, {
        params: { id: client.id },
        body: {
          certificateNumber: 'F20-118',
          issuedOn: '2026-01-10',
          validFrom: '2026-01-10',
          validTo: '2026-12-31',
        },
      }),
    );
    const { document } = ok(await c.validate(draft));
    expect(document.taxes[0]?.exemptionReason).toContain('F20-118');
  });

  it('refuses a validation without lines, without right, or beyond the monthly quota', async () => {
    const c = await w.company({ monthlyInvoices: 1 });
    const [client, water] = [await c.client(), await c.product()];
    const empty = await c.draft('FACTURE', client.id, []);
    expect(empty.blockers).toEqual(['NO_LINES']);
    const lines = [{ productId: water.id, quantity: '1' }];
    const draft = await c.draft('FACTURE', client.id, lines);
    const reader = await c.person(['sales.document.read']);
    expect((await c.validate(draft, {}, reader)).status).toBe(403);
    ok(await c.validate(draft));
    const second = await c.draft('FACTURE', client.id, lines);
    expect((await c.validate(second)).problem.code).toBe('quota.exceeded');
    ok(await c.validate(await c.draft('BL', client.id, lines)));
  });

  it('shows nothing to another customer, or when the module is closed', async () => {
    const [c, other, closed] = [
      await w.company(),
      await w.company(),
      await w.company({ modules: { wholesale_core: false } }),
    ];
    const [client, water] = [await c.client(), await c.product()];
    const draft = await c.draft('BL', client.id, [{ productId: water.id, quantity: '1' }]);
    for (const { call } of [other, closed]) {
      const answer = await call(api.salesDocuments.get, { params: { id: draft.id } });
      expect(answer.status).toBe(404);
    }
    const stolen = await other.call(api.salesDocuments.create, {
      body: { type: 'BL', clientId: client.id, lines: [] },
    });
    expect(stolen.status).toBe(404);
  });
});
