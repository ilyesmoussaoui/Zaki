import { api } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import {
  add,
  compare,
  isNegative,
  isPositive,
  multiply,
  negate,
  round,
  subtract,
  sum,
} from '../src/decimal.js';
import {
  averageOf,
  heldBy,
  kindOf,
  LINKS,
  moveCrates,
  MOVES,
  opposite,
  RETURNABLES,
  seedCrates,
} from './crates.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import { SUPPLIERS } from './purchasing.js';
import { CLIENTS } from './world.js';

const partnerOf = (id: string) => {
  const client = CLIENTS.find((item) => item.id === id);
  return { person: found(client ?? SUPPLIERS.find((item) => item.id === id)), client };
};
const balanceOf = (id: string): api.PartnerDeposits => {
  const { person, client } = partnerOf(id);
  const items = heldBy(id);
  return {
    partnerId: id,
    partnerCode: person.code,
    partnerName: person.legalName,
    isClient: client !== undefined,
    isSupplier: client === undefined,
    amount: sum(items.map(({ amount }) => amount)),
    items,
  };
};
const FLOWS = {
  CLIENT_RETURN: 'RETURNED_BY_PARTNER',
  SUPPLIER_RETURN: 'RETURNED_TO_PARTNER',
  LOSS: 'LOSS_CHARGED',
  ADJUSTMENT: 'ADJUSTMENT',
} as const;

/** The money of a return: a client owes less, and we owe a supplier less. */
function credit(partnerId: string, amount: string) {
  const { person } = partnerOf(partnerId);
  person.balance = subtract(person.balance, amount);
}

export const deposits: MockArea = () => {
  seedCrates(CLIENTS, SUPPLIERS);
  return [
    route(api.returnables.list, ({ query }) => ({
      items: RETURNABLES.filter((item) => item.isArchived === (query.archived === 'true')),
    })),
    route(api.returnables.create, ({ body }) => {
      if (RETURNABLES.some(({ code }) => code === body.code)) {
        throw new MockProblem('resource.already_exists', {
          fields: [{ path: 'code', code: 'already_exists' }],
        });
      }
      const created = {
        ...body,
        nameAr: body.nameAr ?? null,
        id: uuid(),
        isArchived: false,
        version: 1,
      };
      RETURNABLES.push(created);
      return created;
    }),
    route(api.returnables.update, ({ params, body }) => {
      const item = kindOf(params.id);
      if (item.version !== body.version) throw new MockProblem('resource.version_conflict');
      Object.assign(item, body, { version: item.version + 1 });
      return { ...item };
    }),
    route(api.returnables.ofProduct, ({ params }) => ({ items: LINKS.get(params.id) ?? [] })),
    route(api.returnables.setOfProduct, ({ params, body }) => {
      LINKS.set(params.id, body.items);
      return { items: body.items };
    }),

    route(api.packagingDeposits.balances, ({ query }) =>
      page(
        [...CLIENTS, ...SUPPLIERS]
          .map(({ id }) => balanceOf(id))
          .filter(
            (item) =>
              matches(query.q, item.partnerName, item.partnerCode) &&
              item.items.some(
                ({ quantity }) =>
                  query.show === 'all' || isNegative(quantity) === (query.show === 'theirs'),
              ),
          )
          .toSorted((a, b) => a.partnerName.localeCompare(b.partnerName)),
      ),
    ),
    route(api.packagingDeposits.ofPartner, ({ params }) => balanceOf(params.id)),
    route(api.packagingDeposits.movements, ({ query }) =>
      page(
        MOVES.filter(
          (item) =>
            (!query.partnerId || item.partnerId === query.partnerId) &&
            matches(query.q, item.partnerName, item.reference) &&
            (!query.from || item.date >= query.from) &&
            (!query.to || item.date <= query.to),
        ),
      ),
    ),
    route(api.packagingDeposits.record, ({ body }) => {
      const { person } = partnerOf(body.partnerId);
      const planned = body.lines.map((line, index) => {
        const crate = kindOf(line.returnableId);
        if (body.kind === 'ADJUSTMENT') {
          return { crate, quantity: line.quantity, unitDeposit: line.unitDeposit };
        }
        const held =
          heldBy(person.id).find((item) => item.returnableId === crate.id)?.quantity ?? '0';
        const most = isPositive(held) ? held : opposite(held);
        if (compare(line.quantity, most) > 0) {
          throw new MockProblem('inventory.deposit_exceeds_balance', {
            params: { returnable: crate.nameFr, held: most },
            fields: [{ path: `lines.${String(index)}.quantity`, code: 'more_than_held' }],
          });
        }
        return {
          crate,
          quantity: isPositive(held) ? negate(line.quantity) : line.quantity,
          unitDeposit: averageOf(person.id, crate.id),
        };
      });
      let money = '0';
      const movements = planned.map(({ crate, quantity, unitDeposit }) => {
        const unit = unitDeposit ?? crate.depositAmount;
        const size = isNegative(quantity) ? opposite(quantity) : quantity;
        money = add(money, round(multiply(size, unit), 2));
        return moveCrates(person, crate, FLOWS[body.kind], quantity, {
          unitDeposit: unit,
          note: body.note ?? null,
        });
      });
      if (body.kind.endsWith('RETURN')) credit(person.id, money);
      return { balance: balanceOf(person.id), movements };
    }),
    route(api.packagingDeposits.reverse, ({ params, body }) => {
      const first = found(MOVES.find((item) => item.id === params.id));
      if (first.reversedById || first.reversesId || first.reference) {
        throw new MockProblem('resource.invalid_state');
      }
      const { person } = partnerOf(first.partnerId);
      const undone = moveCrates(
        person,
        kindOf(first.returnableId),
        'REVERSAL',
        opposite(first.quantity),
        { unitDeposit: first.unitDeposit, note: body.reason, reversesId: first.id },
      );
      first.reversedById = undone.id;
      if (first.flow.startsWith('RETURNED')) {
        credit(person.id, isNegative(first.amount) ? first.amount : negate(first.amount));
      }
      return { balance: balanceOf(person.id), movements: [undone] };
    }),
  ];
};
