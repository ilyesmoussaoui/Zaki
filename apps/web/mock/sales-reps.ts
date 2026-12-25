import { api } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { found, matches, page, uuid, type MockArea } from './kit.js';

const person = (
  code: string,
  fullName: string,
  extra: Partial<api.SalesRep> = {},
): api.SalesRep => ({
  id: uuid(),
  code,
  fullName,
  isDriver: false,
  user: null,
  employeeId: null,
  phone: null,
  idCardNumber: null,
  archived: false,
  version: 1,
  ...extra,
});

/** The same people on every screen. */
export const SAMIR = person('V01', 'Samir Haddad', { phone: '0550 00 00 01' });
export const LOTFI = person('V02', 'Lotfi Meziane', { phone: '0550 00 00 02' });
export const RYM = person('V03', 'Rym Cherif', { phone: '0550 00 00 04' });
export const HOCINE = person('C01', 'Hocine Daoud', {
  isDriver: true,
  phone: '0550 00 00 03',
  idCardNumber: '100000000000000001',
});

export const salesReps: MockArea = (state) => {
  const account = (username: string) => {
    const user = state.users.find((item) => item.username === username);
    return user ? { id: user.id, fullName: user.fullName } : null;
  };
  const people: api.SalesRep[] = [
    { ...SAMIR, user: account('samir') },
    { ...LOTFI },
    { ...RYM },
    { ...HOCINE, user: account('hocine') },
    person('V04', 'Reda Belkacem', { archived: true }),
  ];
  const userOf = (id: string | null | undefined) => {
    if (!id) return null;
    const user = found(state.users.find((item) => item.id === id));
    return { id, fullName: user.fullName };
  };
  const checkCode = (code: string | undefined, id?: string) => {
    if (people.some((item) => item.code === code && item.id !== id)) {
      throw new MockProblem('resource.already_exists', {
        fields: [{ path: 'code', code: 'already_exists' }],
      });
    }
  };
  return [
    route(api.salesReps.list, ({ query }) =>
      page(
        people
          .filter(
            (item) =>
              (query.archived || !item.archived) &&
              (query.drivers === undefined || item.isDriver === query.drivers) &&
              matches(query.q, item.code, item.fullName),
          )
          .sort((a, b) => a.fullName.localeCompare(b.fullName)),
      ),
    ),
    route(api.salesReps.get, ({ params }) => found(people.find((item) => item.id === params.id))),
    route(api.salesReps.create, ({ body }) => {
      checkCode(body.code);
      const created = person(body.code, body.fullName, {
        isDriver: body.isDriver,
        user: userOf(body.userId),
        employeeId: body.employeeId ?? null,
        phone: body.phone ?? null,
        idCardNumber: body.idCardNumber ?? null,
      });
      people.push(created);
      return created;
    }),
    route(api.salesReps.update, ({ params, body: { version, userId, ...changes } }) => {
      const item = found(people.find((other) => other.id === params.id));
      if (version !== item.version) throw new MockProblem('resource.version_conflict');
      checkCode(changes.code, item.id);
      const given = Object.fromEntries(
        Object.entries(changes).filter(([, value]) => value !== undefined),
      );
      Object.assign(item, given, { version: version + 1 });
      if (userId !== undefined) item.user = userOf(userId);
      return { ...item };
    }),
  ];
};
