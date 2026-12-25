import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  customer,
  startSuperAdmin,
  type Caller,
  type Harness,
  type Json,
} from './testing/harness.js';

let h: Harness;
let admin: Caller;
let cashier: Caller;
let support: Caller;
beforeAll(async () => {
  h = await startSuperAdmin();
  [admin, cashier, support] = [
    await h.signIn('ADMIN'),
    await h.signIn('BILLING', 'Nadia'),
    await h.signIn('SUPPORT'),
  ];
  await admin('POST', '/plans', {
    code: 'PRO',
    nameFr: 'Offre Pro',
    nameAr: 'العرض المحترف',
    preset: 'GROSSISTE_PRO',
  });
  await price('8000.00', '2026-01-01');
  await price('9000.50', '2026-07-01');
});
beforeEach(() => at('2026-06-15'));
afterAll(() => h.close());

const at = (day: string) => void (h.clock.now = new Date(`${day}T09:00:00Z`));
const price = (amountHt: string, validFrom: string) =>
  admin('POST', '/plans/PRO/prices', { billingCycle: 'MONTHLY', amountHt, validFrom });
const statusOf = async (id: string) => (await admin('GET', `/tenants/${id}`)).body.status;

async function subscriber(slug: string, startsOn = '2026-06-01'): Promise<Json> {
  const subscription = { planCode: 'PRO', billingCycle: 'MONTHLY', startsOn };
  const created = await admin(
    'POST',
    '/tenants',
    customer(slug, { start: { kind: 'SUBSCRIPTION', subscription } }),
  );
  const { body } = await admin('GET', `/tenants/${created.body.tenant.id}/subscriptions`);
  return body.items[0];
}
const pay = (id: string, period: 'CURRENT' | 'NEXT', over: object = {}) =>
  cashier('POST', `/subscriptions/${id}/payments`, {
    method: 'BARIDIMOB',
    amount: '8000.00',
    paidOn: '2026-06-28',
    period,
    reference: 'BM-4471',
    ...over,
  });
const confirm = (paymentId: string, settlesPeriod: boolean) =>
  cashier('POST', `/payments/${paymentId}/confirm`, { settlesPeriod });

describe('plans', () => {
  it('ends a price the day before the next one, and keeps the history', async () => {
    const { body } = await support('GET', '/plans');
    expect(body.items[0].prices).toEqual([
      { billingCycle: 'MONTHLY', amountHt: '9000.5000', validFrom: '2026-07-01', validTo: null },
      {
        billingCycle: 'MONTHLY',
        amountHt: '8000.0000',
        validFrom: '2026-01-01',
        validTo: '2026-06-30',
      },
    ]);
    expect((await price('1.00', '2026-03-01')).body.fields[0].code).toBe('not_after_last_price');
  });
});

describe('a subscription', () => {
  it('takes the price of its first day and keeps it', async () => {
    expect((await subscriber('june')).amountHt).toBe('8000.0000');
    expect((await subscriber('july', '2026-07-01')).amountHt).toBe('9000.5000');
  });

  it('refuses a second one, and a cycle without a price', async () => {
    const { tenantId } = await subscriber('single');
    const again = { planCode: 'PRO', billingCycle: 'MONTHLY', startsOn: '2026-08-01' };
    const second = await cashier('POST', `/tenants/${tenantId}/subscriptions`, again);
    expect(second.body.code).toBe('resource.already_exists');
    const yearly = customer('yearly', {
      start: { kind: 'SUBSCRIPTION', subscription: { ...again, billingCycle: 'ANNUAL' } },
    });
    expect((await admin('POST', '/tenants', yearly)).body.code).toBe('billing.price_missing');
  });

  it('is renewed by a confirmed payment that settles the next period', async () => {
    const sub = await subscriber('renewed');
    const recorded = await pay(sub.id, 'NEXT');
    // A cheque or a transfer still has to arrive: recording it renews nothing.
    expect(recorded.body).toMatchObject({ currentPeriodEnd: '2026-06-30' });
    expect(recorded.body.payments[0]).toMatchObject({
      status: 'PENDING',
      amount: '8000.0000',
      periodStart: '2026-07-01',
      periodEnd: '2026-07-31',
      recordedBy: 'Nadia',
    });
    const done = await confirm(recorded.body.payments[0].id, true);
    expect(done.body).toMatchObject({
      currentPeriodStart: '2026-07-01',
      currentPeriodEnd: '2026-07-31',
      renewsOn: '2026-08-01',
      status: 'ACTIVE',
    });
    const twice = await confirm(recorded.body.payments[0].id, true);
    expect(twice.body.code).toBe('resource.invalid_state');
  });

  it('takes instalments without renewing until the last one', async () => {
    const sub = await subscriber('instalments');
    const first = (await pay(sub.id, 'NEXT', { amount: '3000.00' })).body.payments[0].id;
    expect((await confirm(first, false)).body.currentPeriodEnd).toBe('2026-06-30');
    const last = (await pay(sub.id, 'NEXT', { amount: '5000.00' })).body.payments[0].id;
    expect((await confirm(last, true)).body.currentPeriodEnd).toBe('2026-07-31');
  });

  it('refuses to settle a period that was already passed, and keeps the payment pending', async () => {
    const sub = await subscriber('stale');
    const [a, b] = [await pay(sub.id, 'NEXT'), await pay(sub.id, 'NEXT')].map(
      (r) => r.body.payments[0].id,
    );
    await confirm(a, true);
    const july = (await pay(sub.id, 'NEXT')).body.payments[0].id;
    await confirm(july, true);
    expect((await confirm(b, true)).body.code).toBe('billing.period_not_payable');
    const [row] = await h.t.sql('SELECT status FROM subscription_payments WHERE id = $1', [b]);
    expect(row).toEqual({ status: 'PENDING' });
  });

  it('confirms one payment once when two people click together', async () => {
    const sub = await subscriber('double-click');
    const { id } = (await pay(sub.id, 'NEXT')).body.payments[0];
    const answers = await Promise.all([confirm(id, true), confirm(id, true), confirm(id, true)]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const { body } = await admin('GET', `/tenants/${sub.tenantId}/subscriptions`);
    expect(body.items[0].currentPeriodEnd).toBe('2026-07-31');
  });

  it('needs a reference except in cash, and a positive amount', async () => {
    const sub = await subscriber('reference');
    expect((await pay(sub.id, 'NEXT', { reference: null })).body.fields[0].path).toBe('reference');
    expect((await pay(sub.id, 'NEXT', { method: 'CASH', reference: null })).status).toBe(201);
    expect((await pay(sub.id, 'NEXT', { amount: '0.00' })).status).toBe(400);
    expect((await support('POST', `/subscriptions/${sub.id}/payments`, {})).status).toBe(403);
  });

  it('rejects a pending payment and refunds a confirmed one, with a reason', async () => {
    const sub = await subscriber('refund');
    const { id } = (await pay(sub.id, 'NEXT')).body.payments[0];
    const close = (how: string) =>
      cashier('POST', `/payments/${id}/${how}`, { reason: 'Virement annulé par la banque' });
    expect((await close('refund')).body.code).toBe('resource.invalid_state');
    await confirm(id, true);
    expect((await close('reject')).body.code).toBe('resource.invalid_state');
    const refunded = await close('refund');
    expect(refunded.body.payments[0].status).toBe('REFUNDED');
    expect(refunded.body.currentPeriodEnd).toBe('2026-07-31');
  });
});

describe('the past-due job', () => {
  const run = async () => {
    for (const job of h.module.jobs ?? []) await job.run(h.clock.now);
  };

  it('waits for the last day, marks once, suspends nobody, and a payment ends it', async () => {
    const sub = await subscriber('late');
    at('2026-06-30');
    await run();
    expect(await statusOf(sub.tenantId)).toBe('ACTIVE');
    at('2026-07-01');
    await Promise.all([run(), run()]);
    expect(await statusOf(sub.tenantId)).toBe('PAST_DUE');
    const marks = await h.t.sql(
      "SELECT 1 FROM platform_audit_logs WHERE tenant_id = $1 AND action = 'super-admin.tenant.past_due'",
      [sub.tenantId],
    );
    expect(marks).toHaveLength(1);
    const view = await admin('GET', `/tenants/${sub.tenantId}/entitlements`);
    expect(view.body.snapshot.lifecycle).toBe('ACTIVE');

    at('2026-07-20');
    const due = await support('GET', '/renewals?withinDays=0');
    const mine = due.body.items.find((r: Json) => r.id === sub.id);
    expect(mine.renewal).toEqual({ daysLeft: -20, state: 'GRACE_EXPIRED' });

    const { id } = (await pay(sub.id, 'NEXT')).body.payments[0];
    expect((await confirm(id, true)).body.status).toBe('ACTIVE');
    expect(await statusOf(sub.tenantId)).toBe('ACTIVE');
  });

  it('keeps a cancelled customer until the end of the paid period', async () => {
    const sub = await subscriber('leaving');
    const cancelled = await cashier('POST', `/subscriptions/${sub.id}/cancel`, {
      reason: 'Le client arrête son activité',
      version: sub.version,
    });
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', renewsOn: null });
    at('2026-06-30');
    await run();
    expect(await statusOf(sub.tenantId)).toBe('ACTIVE');
    at('2026-07-01');
    await run();
    expect(await statusOf(sub.tenantId)).toBe('PAST_DUE');
  });

  it('marks a trial the day after it ends', async () => {
    const start = { kind: 'TRIAL', days: 10 };
    const { id } = (await admin('POST', '/tenants', customer('trial', { start }))).body.tenant;
    at('2026-06-25');
    await run();
    expect(await statusOf(id)).toBe('TRIAL');
    at('2026-06-26');
    await run();
    expect(await statusOf(id)).toBe('PAST_DUE');
  });
});
