import { ALERT_CODES, ALERT_RULES, api, isOpen, type AlertCode } from '@zaki/contracts';
import { MockProblem, route, sampleBoard, SAMPLE_ALERTS } from '@zaki/ui/testing';
import { found, nothing, page, uuid, type MockArea } from './kit.js';

type Channel = api.AlertChannel;
type Rule = api.AlertRule;

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

export const owner: MockArea = (state) => {
  const me = () => {
    const user = found(state.users[0]);
    return { id: user.id, fullName: user.fullName };
  };
  const channel = (kind: Channel['kind'], label: string, own: Partial<Channel> = {}): Channel => ({
    id: uuid(),
    kind,
    label,
    target: null,
    user: me(),
    isConfirmed: false,
    lastSentAt: null,
    problem: null,
    ...own,
  });
  let channels: Channel[] = [
    channel('TELEGRAM', 'Téléphone de Karim', { isConfirmed: true, lastSentAt: inMinutes(-12) }),
    channel('WEBHOOK', 'Tableau du bureau', {
      target: 'https://bureau.example.dz/zaki',
      isConfirmed: true,
      lastSentAt: inMinutes(-1500),
      problem: 'UNREACHABLE',
    }),
  ];
  const [phone, office] = channels.map(({ id }) => id);
  const mine = (code: AlertCode) =>
    [phone, ...(code === 'DAILY_DIGEST' ? [office] : [])].filter((id) => id !== undefined);
  const rules: Rule[] = ALERT_CODES.map((code) => {
    const { severity, threshold, days, sendAt } = ALERT_RULES[code];
    return {
      id: uuid(),
      code,
      severity,
      isActive: true,
      threshold: threshold ?? null,
      days: days ?? null,
      sendAt: sendAt ?? null,
      channelIds: code === 'LOW_STOCK' ? [] : mine(code),
      version: 1,
    };
  }).sort(
    (a, b) => Object.keys(ALERT_RULES).indexOf(a.code) - Object.keys(ALERT_RULES).indexOf(b.code),
  );
  const isGiven = (code: AlertCode) => isOpen(ALERT_RULES[code].gate, state.rights);
  const added = (item: Channel) => {
    channels = [...channels, item];
    return item;
  };
  const one = (id: string) => found(channels.find((item) => item.id === id));
  const change = (id: string, next: Partial<Channel>) => {
    const item = { ...one(id), ...next };
    channels = channels.map((other) => (other.id === id ? item : other));
    return item;
  };
  return [
    route(api.ownerDashboard.get, () => ({
      ...sampleBoard(),
      alerts: SAMPLE_ALERTS.slice(0, 4).filter(({ code }) => isGiven(code)),
    })),
    route(api.ownerAlerts.list, ({ query }) =>
      page(
        SAMPLE_ALERTS.filter(
          ({ code }) => isGiven(code) && (query.code === undefined || query.code === code),
        ),
      ),
    ),
    route(api.alertRules.list, () => ({ items: rules.filter(({ code }) => isGiven(code)) })),
    route(api.alertRules.update, ({ params: { id }, body: { version, ...body } }) => {
      const rule = found(rules.find((item) => item.id === id));
      if (rule.version !== version) throw new MockProblem('resource.version_conflict');
      const next = Object.fromEntries(
        Object.entries(body).filter(([, value]) => value !== undefined),
      );
      return Object.assign(rule, next, { version: version + 1 });
    }),
    route(api.alertChannels.list, () => ({
      items: channels,
      available: [
        ...(state.rights.flags.enable_telegram_owner_alerts ? (['TELEGRAM'] as const) : []),
        ...(state.rights.flags.enable_whatsapp_owner_alerts ? (['WHATSAPP'] as const) : []),
        'WEBHOOK' as const,
      ],
    })),
    route(api.alertChannels.addTelegram, ({ body }) => {
      const item = added(channel('TELEGRAM', body.label));
      // As if the owner scanned the code a few seconds later.
      setTimeout(() => {
        if (channels.some(({ id }) => id === item.id)) change(item.id, { isConfirmed: true });
      }, 6000);
      return {
        channel: item,
        link: 'https://t.me/ZakiExempleBot?start=exemple-de-lien-sans-valeur',
        expiresAt: inMinutes(15),
      };
    }),
    route(api.alertChannels.addWhatsapp, ({ body }) => ({
      channel: added(channel('WHATSAPP', body.label, { target: body.phone })),
      expiresAt: inMinutes(15),
    })),
    route(api.alertChannels.confirm, ({ params: { id }, body }) => {
      if (body.code === '000000') throw new MockProblem('owner.code_refused');
      return change(id, { isConfirmed: true });
    }),
    route(api.alertChannels.addWebhook, ({ body }) => ({
      channel: added(channel('WEBHOOK', body.label, { target: body.url, isConfirmed: true })),
      secret: 'exemple-de-cle-sans-valeur-4f1c9a',
    })),
    route(api.alertChannels.secret, () => ({ secret: 'exemple-de-cle-sans-valeur-4f1c9a' })),
    route(api.alertChannels.test, ({ params: { id } }) => {
      if (one(id).problem) throw new MockProblem('owner.message_not_delivered');
      return change(id, { lastSentAt: new Date().toISOString() });
    }),
    route(api.alertChannels.remove, ({ params: { id } }) => {
      channels = channels.filter((item) => item.id !== id);
      for (const rule of rules) rule.channelIds = rule.channelIds.filter((other) => other !== id);
      return nothing;
    }),
  ];
};
