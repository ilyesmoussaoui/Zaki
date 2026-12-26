import { api } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { clientOf } from './clients.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import { documentOf, portalDraft } from './sales.js';
import { at, CLIENTS, FAMILIES } from './world.js';

const STATES = { DRAFT: 'WAITING', VALIDATED: 'CONFIRMED', DISCARDED: 'REFUSED' } as const;

const inviteOf = (person: api.PortalPerson): api.PortalInvitation => ({
  person,
  link: `https://zaki.example/portail/invitation#${'Qm7xKd2vTn8sWc4hRb6yLa'}.${'p9Zf3Jt5Vg1Xe7Mn2Bk4Hq8Ur6Yc0Dw5Sa3Ti9Lo1Gj'}`,
  expiresAt: at(7),
});

const received = (
  place: number,
  sentBy: string,
  phone: string | null,
  days: number,
  lines: Parameters<typeof portalDraft>[1],
  askedTtc?: string,
) => {
  const doc = portalDraft(found(CLIENTS[place]).id, lines);
  return {
    id: doc.id,
    sentBy,
    phone,
    sentAt: at(days, '08:14'),
    askedTtc: askedTtc ?? doc.totalTtc,
  };
};
const orders = [
  received(1, 'Meriem Toumi', null, -1, [
    [0, '20'],
    [2, '15'],
    [4, '40'],
  ]),
  received(0, 'Amine Yahiaoui', '+213550121141', 0, [
    [1, '10'],
    [3, '30'],
  ]),
];

/** The clients' side is `apps/portal`. Here is what the office sees of it. */
export const portal: MockArea = () => {
  const [first, second, third] = CLIENTS;
  if (!first || !second || !third) throw new Error('No sample client');
  const person = (
    client: typeof first,
    fullName: string,
    extra: Partial<api.PortalPerson>,
  ): api.PortalPerson => ({
    id: uuid(),
    clientId: client.id,
    clientCode: client.code,
    clientName: client.legalName,
    clientNameAr: client.legalNameAr,
    fullName,
    phone: null,
    email: null,
    seesAccount: true,
    state: 'ACTIVE',
    lastLoginAt: at(0, '07:52'),
    version: 1,
    ...extra,
  });
  const people = [
    person(first, 'Amine Yahiaoui', { phone: '+213550121141' }),
    person(first, 'Sofiane Kaci', {
      phone: '+213661200314',
      seesAccount: false,
      lastLoginAt: at(-3),
    }),
    person(second, 'Meriem Toumi', { email: 'achats@mitidja.example', lastLoginAt: at(-1) }),
    person(third, 'Farid Bensalem', {
      phone: '+213770458210',
      state: 'EXPIRED',
      lastLoginAt: null,
    }),
  ];
  const show = (sent: (typeof orders)[number]): api.ReceivedOrder => {
    const doc = documentOf(sent.id);
    return {
      ...sent,
      state: STATES[doc.status],
      reference: doc.number ?? doc.draftRef ?? '',
      clientId: doc.clientId,
      clientName: doc.clientName,
      clientNameAr: doc.clientNameAr,
      lineCount: doc.lines.length,
      totalTtc: doc.totalTtc,
      version: doc.version,
    };
  };
  let settings: api.PortalSettings = {
    acceptsOrders: true,
    showsAvailability: true,
    minimumOrderHt: '20000.0000',
    welcomeFr: 'Commandez avant 16 h, nous livrons le lendemain à Blida et Alger.',
    welcomeAr: 'اطلب قبل الساعة 16، ونسلّم في الغد في البليدة والجزائر.',
    hiddenFamilyIds: FAMILIES.slice(2, 3).map(({ id }) => id),
    address: 'https://zaki.example/portail/tell-negoce',
    version: 1,
  };
  const checkLogin = (phone: string | null | undefined, id?: string) => {
    if (phone && people.some((item) => item.phone === phone && item.id !== id)) {
      throw new MockProblem('portal.login_taken');
    }
  };
  return [
    route(api.receivedOrders.count, () => ({
      waiting: orders.filter(({ id }) => documentOf(id).status === 'DRAFT').length,
    })),
    route(api.receivedOrders.list, ({ query }) =>
      page(
        orders.map(show).filter((order) => query.waiting !== 'true' || order.state === 'WAITING'),
      ),
    ),
    route(api.portalPeople.list, ({ query }) =>
      page(
        people.filter(
          (item) =>
            (!query.clientId || item.clientId === query.clientId) &&
            matches(query.q, item.fullName, item.clientName, item.phone, item.email),
        ),
      ),
    ),
    route(api.portalPeople.create, ({ body }) => {
      checkLogin(body.phone);
      const { clientId, ...contact } = body;
      const made = person(clientOf(clientId), body.fullName, {
        ...contact,
        state: 'INVITED',
        lastLoginAt: null,
      });
      people.unshift(made);
      return inviteOf(made);
    }),
    route(api.portalPeople.update, ({ params, body }) => {
      const item = found(people.find(({ id }) => id === params.id));
      if (item.version !== body.version) throw new MockProblem('resource.version_conflict');
      checkLogin(body.phone, item.id);
      const { isActive, version, ...change } = body;
      return Object.assign(item, change, {
        version: version + 1,
        ...(isActive === undefined ? {} : { state: isActive ? 'ACTIVE' : 'DISABLED' }),
      });
    }),
    route(api.portalPeople.invite, ({ params }) => {
      const item = found(people.find(({ id }) => id === params.id));
      if (item.state === 'EXPIRED') item.state = 'INVITED';
      return inviteOf(item);
    }),
    route(api.portalAdmin.settings, () => settings),
    route(api.portalAdmin.saveSettings, ({ body }) => {
      settings = { ...settings, ...body, version: settings.version + 1 };
      return settings;
    }),
  ];
};
