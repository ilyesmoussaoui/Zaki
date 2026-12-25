import { api, PERMISSION_KEYS } from '@zaki/contracts';
import { MockProblem, route, sampleBoard, SAMPLE_ALERTS } from '@zaki/ui/testing';

/** The owner's side of the sample company. `?proprietaire=ferme` answers as without the module. */
export function ownerRoutes(isClosed: () => boolean) {
  const dossier = (id: string, code: string, legalName: string, legalNameAr: string) => ({
    id: `01940000-0000-7000-8000-00000000000${id}`,
    code,
    legalName,
    legalNameAr,
    isDefault: id === '2',
    permissions: [...PERMISSION_KEYS],
  });
  const me: api.Me = {
    user: {
      id: '01940000-0000-7000-8000-000000000009',
      username: 'karim',
      fullName: 'Karim Benali',
      fullNameAr: 'كريم بن علي',
      locale: 'fr',
      isTenantOwner: true,
      mustChangePassword: false,
      preferences: {},
    },
    tenant: {
      id: '01940000-0000-7000-8000-000000000001',
      slug: 'tell-negoce',
      displayName: 'Tell Négoce',
    },
    dossiers: [
      dossier('2', 'SIEGE', 'SARL Tell Négoce', 'ش.ذ.م.م تل للتجارة'),
      dossier('3', 'BLIDA', 'EURL Tell Blida', 'م.ذ.ش.و تل البليدة'),
    ],
    impersonation: null,
  };
  const KEY = 'mock.owner';
  const signedIn = () => {
    if (sessionStorage.getItem(KEY) === null) throw new MockProblem('auth.unauthenticated');
  };
  return [
    route(api.session.me, () => {
      signedIn();
      return me;
    }),
    route(api.session.login, ({ body }) => {
      if (body.password === 'incorrect') throw new MockProblem('auth.invalid_credentials');
      sessionStorage.setItem(KEY, '1');
      return me;
    }),
    route(api.session.logout, () => {
      sessionStorage.removeItem(KEY);
      return null as never;
    }),
    route(api.ownerDashboard.get, () => {
      signedIn();
      if (isClosed()) throw new MockProblem('resource.not_found');
      return sampleBoard();
    }),
    route(api.ownerAlerts.list, () => {
      signedIn();
      return { items: [...SAMPLE_ALERTS], nextCursor: null };
    }),
  ];
}
