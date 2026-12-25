import { api, type PermissionKey } from '@zaki/contracts';
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isAllowed, isPrivate } from '../channels/webhook.js';
import { createWorld, ok, sell, type Company, type World } from './harness.js';

let w: World;
beforeAll(async () => void (w = await createWorld()));
afterAll(() => w.close());
beforeEach(() => {
  w.at('2026-06-15T09:00:00Z');
  for (const service of [w.telegram, w.whatsapp, w.webhook]) service.received.length = 0;
  w.state.telegram = w.state.whatsapp = w.state.webhook = { status: 200 };
});

const FLAGS = { enable_telegram_owner_alerts: true, enable_whatsapp_owner_alerts: true };
const addWebhook = async (c: Pick<Company, 'call'>) =>
  ok(
    await c.call(api.alertChannels.addWebhook, {
      body: { label: 'Mon programme', url: `${w.webhook.url}/zaki` },
    }),
  );
/** Something worth telling. */
async function loss(c: Company) {
  const water = await c.product();
  await sell(c, 'BL', { productId: water.id, quantity: '10', unitPriceHt: '50' });
  await w.settle();
}
const channelsOf = async (c: Company) => ok(await c.call(api.alertChannels.list)).items;

describe('the webhook', () => {
  it('receives signed facts, once', async () => {
    const c = await w.company();
    const { channel, secret } = await addWebhook(c);
    await loss(c);
    await w.deliver();
    await w.deliver();
    expect(w.webhook.received).toHaveLength(1);
    const [sent] = w.webhook.received;
    expect(sent?.body).toMatchObject({
      ...{ code: 'BELOW_COST', severity: 'WARNING', at: '2026-06-15T09:00:00.000Z' },
      data: { loss: '100.0000' },
      text: { title: 'Vente sous le prix de revient' },
    });
    const time = String(sent?.headers['x-zaki-timestamp']);
    const expected = createHmac('sha256', secret)
      .update(`${time}.${sent?.raw ?? ''}`)
      .digest('hex');
    expect(sent?.headers['x-zaki-signature']).toBe(expected);
    expect(ok(await c.call(api.alertChannels.secret, { params: { id: channel.id } }))).toEqual({
      secret,
    });
    expect(await channelsOf(c)).toMatchObject([{ lastSentAt: expect.any(String), problem: null }]);
  });

  it('tries again later and later, with the same id, then gives up', async () => {
    const c = await w.company();
    await addWebhook(c);
    w.state.webhook = { status: 503 };
    await loss(c);
    await w.deliver();
    expect(await channelsOf(c)).toMatchObject([{ problem: 'UNREACHABLE', lastSentAt: null }]);
    await w.deliver();
    expect(w.webhook.received).toHaveLength(1);
    w.at('2026-06-15T09:00:03Z');
    w.state.webhook = { status: 200 };
    await w.deliver();
    expect(w.webhook.received).toHaveLength(2);
    expect(w.webhook.received[0]?.body.id).toBe(w.webhook.received[1]?.body.id);
    expect(await channelsOf(c)).toMatchObject([{ problem: null }]);

    w.state.webhook = { status: 503 };
    await loss(c);
    w.at('2026-06-17T08:59:00Z');
    await w.deliver();
    w.at('2026-06-19T09:00:00Z');
    await w.deliver();
    const calls = w.webhook.received.length;
    w.at('2026-06-20T09:00:00Z');
    await w.deliver();
    expect(w.webhook.received).toHaveLength(calls);
  });

  it('does not repeat a message when two workers run', async () => {
    const c = await w.company();
    await addWebhook(c);
    await loss(c);
    await Promise.all([w.deliver(), w.deliver(), w.deliver()]);
    expect(w.webhook.received).toHaveLength(1);
  });

  it('is told nothing after its module, its rule or itself is gone', async () => {
    const c = await w.company();
    const { channel } = await addWebhook(c);
    await loss(c);
    w.rights.set(c.tenantId, { modules: { owner_alerts: false } });
    await w.deliver();
    w.rights.set(c.tenantId, {});
    await w.deliver();
    await loss(c);
    ok(await c.call(api.alertChannels.remove, { params: { id: channel.id } }));
    await w.deliver();
    expect(w.webhook.received).toEqual([]);
    expect(await channelsOf(c)).toEqual([]);
  });

  it('never leads into a private network from the cloud', async () => {
    for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.5', '192.168.1.1'])
      expect(isPrivate(ip)).toBe(true);
    for (const ip of ['::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '0.0.0.0'])
      expect(isPrivate(ip)).toBe(true);
    for (const ip of ['105.96.1.1', '2a00:1450::1']) expect(isPrivate(ip)).toBe(false);
    expect(await isAllowed('https://105.96.1.1/x', false)).toBe(true);
    for (const url of [
      'http://105.96.1.1/x',
      'https://10.0.0.1/',
      'https://[::1]/',
      'https://localhost/',
      'https://2130706433/',
      'https://user:pass@105.96.1.1/',
    ]) {
      expect([url, await isAllowed(url, false)]).toEqual([url, false]);
    }
    expect(await isAllowed('http://192.168.1.20:8080/hook', true)).toBe(true);
  });
});

describe('Telegram', () => {
  let updates = 0;
  const start = (text: string, type = 'private', id = 42) =>
    void w.state.updates.push({
      update_id: (updates += 1),
      message: { text, chat: { id, type }, from: { language_code: 'fr' } },
    });
  const messages = () => w.telegram.received.filter((r) => r.path.endsWith('/sendMessage'));
  const add = async (c: Company) =>
    ok(await c.call(api.alertChannels.addTelegram, { body: { label: 'Mon téléphone' } }));

  it('is joined with a link that works once, from a private chat', async () => {
    const c = await w.company({ flags: FLAGS });
    const { link, channel } = await add(c);
    expect(link).toMatch(/^https:\/\/t\.me\/ZakiTestBot\?start=[\w-]{1,64}$/);
    expect(channel).toMatchObject({ kind: 'TELEGRAM', isConfirmed: false, target: null });
    await loss(c);
    const code = new URL(link).searchParams.get('start') ?? '';
    start(`/start ${code}`, 'group');
    await w.linkTelegram();
    expect(await channelsOf(c)).toMatchObject([{ isConfirmed: false }]);
    start(`/start ${code}`);
    await w.linkTelegram();
    await w.linkTelegram();
    expect(await channelsOf(c)).toMatchObject([{ isConfirmed: true }]);
    expect(messages()).toHaveLength(1);
    // Another phone with the same link gets nothing.
    start(`/start ${code}`, 'private', 43);
    await w.linkTelegram();
    expect(messages().at(-1)?.body).toMatchObject({ chat_id: '43' });
    expect(String(messages().at(-1)?.body.text)).toContain('plus valable');

    // What happened before the phone was joined is not sent. What comes next is.
    await w.deliver();
    expect(messages()).toHaveLength(2);
    await loss(c);
    await w.deliver();
    expect(messages()).toHaveLength(3);
    expect(messages().at(-1)?.body).toMatchObject({ chat_id: '42', parse_mode: 'HTML' });
  });

  it('refuses an old link, and one that is not ours', async () => {
    const c = await w.company({ flags: FLAGS });
    const { link } = await add(c);
    w.at('2026-06-15T09:16:00Z');
    start(`/start ${new URL(link).searchParams.get('start')}`);
    start('/start hello');
    start('/start');
    start('Bonjour');
    await w.linkTelegram();
    expect(await channelsOf(c)).toMatchObject([{ isConfirmed: false }]);
    expect(messages()).toHaveLength(3);
  });

  it('stops trying when the owner blocked the bot, and says so', async () => {
    const c = await w.company({ flags: FLAGS });
    const { link, channel } = await add(c);
    start(`/start ${new URL(link).searchParams.get('start')}`);
    await w.linkTelegram();
    w.state.telegram = { status: 403, body: { ok: false, description: 'bot was blocked' } };
    const test = await c.call(api.alertChannels.test, { params: { id: channel.id } });
    expect([test.status, test.problem.code]).toEqual([502, 'owner.message_not_delivered']);
    await loss(c);
    await w.deliver();
    expect(await channelsOf(c)).toMatchObject([{ problem: 'BLOCKED' }]);
    const calls = messages().length;
    w.at('2026-06-15T10:00:00Z');
    await w.deliver();
    expect(messages()).toHaveLength(calls);
    const [row] = await w.t.sql<{ last_error: string }>(
      'SELECT last_error FROM alert_deliveries WHERE channel_id = $1',
      [channel.id],
    );
    expect(row?.last_error).not.toContain('TEST-TOKEN');
  });
});

describe('WhatsApp', () => {
  const add = (c: Company, phone = '+213550123456') =>
    c.call(api.alertChannels.addWhatsapp, { body: { label: 'Patron', phone } });
  const codeSent = () => {
    const template = w.whatsapp.received.at(-1)?.body.template as {
      components: { parameters: { text: string }[] }[];
    };
    return template.components[0]?.parameters[0]?.text ?? '';
  };

  it('writes to a number only after its owner typed the code', async () => {
    const c = await w.company({ flags: FLAGS });
    const { channel } = ok(await add(c));
    const params = { id: channel.id };
    expect(w.whatsapp.received[0]).toMatchObject({
      path: '/1000/messages',
      headers: { authorization: 'Bearer TEST-TOKEN' },
      body: { to: '213550123456', type: 'template', template: { name: 'zaki_code' } },
    });
    const code = codeSent();
    const wrong = code === '000000' ? '111111' : '000000';
    const confirm = (typed: string) =>
      c.call(api.alertChannels.confirm, { params, body: { code: typed } });
    expect((await confirm(wrong)).problem.code).toBe('owner.code_refused');
    await loss(c);
    await w.deliver();
    expect(w.whatsapp.received).toHaveLength(1);
    expect(ok(await confirm(code)).isConfirmed).toBe(true);
    await loss(c);
    await w.deliver();
    expect(w.whatsapp.received).toHaveLength(2);
    const { template } = w.whatsapp.received[1]?.body as {
      template: {
        name: string;
        language: object;
        components: { parameters: { text: string }[] }[];
      };
    };
    expect(template).toMatchObject({ name: 'zaki_alerte', language: { code: 'fr' } });
    const values = template.components[0]?.parameters.map((p) => p.text) ?? [];
    expect(values).toHaveLength(3);
    expect(values.join('')).not.toMatch(/[\n\t]/);
  });

  it('locks a code after five wrong tries', async () => {
    const c = await w.company({ flags: FLAGS });
    const { channel } = ok(await add(c));
    const code = codeSent();
    const wrong = code === '000000' ? '111111' : '000000';
    const confirm = (typed: string) =>
      c.call(api.alertChannels.confirm, { params: { id: channel.id }, body: { code: typed } });
    for (let i = 0; i < 5; i += 1) await confirm(wrong);
    expect((await confirm(code)).problem.code).toBe('owner.code_refused');
  });

  it('keeps nothing when the code could not leave, and ten numbers a day at most', async () => {
    const c = await w.company({ flags: FLAGS });
    w.state.whatsapp = { status: 400, body: { error: { code: 131026, message: 'x' } } };
    expect((await add(c)).problem.code).toBe('owner.message_not_delivered');
    expect(await channelsOf(c)).toEqual([]);
    w.state.whatsapp = { status: 200 };
    for (let i = 1; i < 10; i += 1) ok(await add(c, `+21355012345${i}`));
    expect((await add(c)).problem.code).toBe('request.rate_limited');
  });
});

describe('who may choose', () => {
  it('offers only what the plan and the installation have', async () => {
    const c = await w.company({ flags: { enable_telegram_owner_alerts: true } });
    expect(ok(await c.call(api.alertChannels.list)).available).toEqual(['TELEGRAM', 'WEBHOOK']);
    const body = { label: 'Patron', phone: '+213550123456' };
    expect((await c.call(api.alertChannels.addWhatsapp, { body })).status).toBe(404);
  });

  it('needs the right to see costs, because the messages carry margins', async () => {
    const c = await w.company();
    const manager = await c.person(['owner.alert.manage'] satisfies PermissionKey[]);
    const body = { label: 'Moi', url: `${w.webhook.url}/x` };
    expect((await manager.call(api.alertChannels.addWebhook, { body })).status).toBe(403);
  });

  it('stops when the person loses the company or the account', async () => {
    const c = await w.company();
    const partner = await c.person(c.all);
    await addWebhook(partner);
    const other = randomUUID();
    await w.t.sql(
      `INSERT INTO dossiers SELECT (jsonb_populate_record(d, jsonb_build_object(
         'id', $2::text, 'code', 'AUTRE', 'is_default', false, 'nif', '000000000000099'))).* FROM dossiers d WHERE id = $1`,
      [c.dossierId, other],
    );
    const isTold = async () => {
      const before = w.webhook.received.length;
      await loss(c);
      await w.deliver();
      return w.webhook.received.length > before;
    };
    const rights = ['owner.alert.read', 'inventory.cost.read'] satisfies PermissionKey[];
    await w.setRole(c, partner.userId, rights, c.dossierId);
    expect(await isTold()).toBe(true);
    await w.setRole(c, partner.userId, rights, other);
    expect(await isTold()).toBe(false);
    await w.setRole(c, partner.userId, ['inventory.cost.read'], c.dossierId);
    expect(await isTold()).toBe(false);
    await w.setRole(c, partner.userId, rights);
    expect(await isTold()).toBe(true);
    for (const status of ['LOCKED', 'DISABLED']) {
      await w.t.sql('UPDATE users SET status = $2::user_status WHERE id = $1', [
        partner.userId,
        status,
      ]);
      expect([status, await isTold()]).toEqual([status, false]);
    }
  });

  it('leaves the margins out once the person may no longer see costs', async () => {
    const c = await w.company();
    const partner = await c.person(c.all);
    await addWebhook(partner);
    // The right is lost after the alert was written, and before it leaves.
    await loss(c);
    await w.setRole(c, partner.userId, ['owner.alert.read']);
    await w.deliver();
    expect(w.webhook.received).toEqual([]);

    w.at('2026-06-15T20:00:00Z');
    await w.watch();
    await w.deliver();
    const digest = w.webhook.received.find((r) => r.body.code === 'DAILY_DIGEST');
    expect(digest?.body.data).toMatchObject({ margin: null, marginRate: null });
    expect(JSON.stringify(digest?.body.text)).not.toMatch(/marge/i);
  });

  it('sends each alert only where the owner asked', async () => {
    const c = await w.company();
    await addWebhook(c);
    const rule = ok(await c.call(api.alertRules.list)).items.find((r) => r.code === 'BELOW_COST');
    expect(rule?.channelIds).toHaveLength(1);
    const body = { version: rule?.version, channelIds: [] };
    ok(await c.call(api.alertRules.update, { params: { id: rule?.id ?? '' }, body }));
    await loss(c);
    await w.deliver();
    expect(w.webhook.received).toEqual([]);
    expect(ok(await c.call(api.ownerAlerts.list)).items).toHaveLength(1);
  });
});
