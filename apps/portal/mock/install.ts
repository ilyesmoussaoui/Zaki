import type { portal } from '@zaki/contracts';
import type { z } from 'zod';
import { createMockFetch, MockProblem, route, type MockRoute } from '@zaki/ui/testing';
import { add, compare } from '@zaki/ui/decimal';
import { account, catalog, orders, session } from '../src/api.js';
import { client, families, id, MINIMUM_HT, price, products, supplier } from './shop.js';

type Order = z.input<typeof portal.portalOrder>;
type State = 'OPEN' | 'CLOSED' | 'BLOCKED';

const TODAY = '2026-12-26';

function sample(
  state: Order['state'],
  reference: string,
  date: string,
  picked: readonly [index: number, quantity: string][],
  extra: Partial<Order> = {},
): Order {
  const lines = picked.flatMap(([index, quantity]) => {
    const product = products[index];
    const packaging = product?.packagings[0];
    return product && packaging
      ? [{ productId: product.id, packagingId: packaging.id, quantity }]
      : [];
  });
  const quote = price(lines);
  return {
    id: id(),
    state,
    reference,
    isFromPortal: true,
    date,
    sentAt: `${date}T09:12:00.000Z`,
    lineCount: quote.lines.length,
    totalTtc: quote.totals.ttc,
    yourReference: null,
    note: null,
    deliveryAddress: client.address,
    sentBy: 'Yasmine B.',
    refusalReason: null,
    lines: quote.lines.flatMap(({ free, ...line }) => [
      { ...line, isFree: false, asked: null, delivered: null },
      ...free.map((goods) => ({
        ...goods,
        isFree: true,
        unitPriceHt: null,
        discountRate: '0.0000',
        lineHt: null,
        asked: null,
        delivered: null,
      })),
    ]),
    removed: [],
    totals: quote.totals,
    deliveries: [],
    canCancel: state === 'SENT',
    ...extra,
  };
}

function sampleOrders(): Order[] {
  const partly = sample('PARTLY_DELIVERED', 'BC/2026/001204', '2026-12-22', [
    [3, '30'],
    [5, '20'],
    [8, '10'],
  ]);
  partly.lines = partly.lines.map((line, index) => ({
    ...line,
    delivered: index === 0 ? '30.0000' : '0.0000',
    asked: index === 0 ? '40.0000' : null,
  }));
  partly.removed = partly.lines.slice(3, 4).map((line) => ({ ...line, quantity: '4.0000' }));
  partly.deliveries = [{ number: 'BL/2026/003391', date: '2026-12-23' }];
  return [
    sample('SENT', 'P-7K2Q', '2026-12-26', [
      [0, '10'],
      [6, '60'],
    ]),
    partly,
    sample('REFUSED', 'P-3M8D', '2026-12-15', [[4, '40']], {
      refusalReason: 'Spaghetti en rupture jusqu’au 5 janvier.',
    }),
    sample(
      'DELIVERED',
      'BC/2026/001163',
      '2026-12-10',
      [
        [1, '15'],
        [7, '12'],
      ],
      { isFromPortal: false, sentAt: null, sentBy: null },
    ),
  ];
}

const invoice = (
  number: string,
  date: string,
  amount: string,
  left: string,
  state: portal.PortalInvoice['state'],
  kind: portal.PortalInvoice['kind'] = 'FACTURE',
) => ({
  id: id(),
  kind,
  number,
  date,
  dueDate: kind === 'AVOIR' ? null : date,
  amount,
  left,
  state,
});

export function mockRoutes({
  signedIn = true,
  ordering = 'OPEN' as State,
  seesAccount = true,
} = {}): MockRoute[] {
  let isIn = signedIn;
  const placed = sampleOrders();
  const invoices = [
    invoice('FAC/2026/000871', '2026-12-23', '148710.0000', '148710.0000', 'UNPAID'),
    invoice('FAC/2026/000802', '2026-12-02', '96420.5000', '46420.5000', 'OVERDUE'),
    invoice('AV/2026/000031', '2026-11-28', '3240.0000', '0.0000', 'PAID', 'AVOIR'),
    invoice('FAC/2026/000745', '2026-11-14', '212300.0000', '0.0000', 'PAID'),
  ];
  const me = () => ({
    fullName: 'Yasmine B.',
    login: '+213550123456',
    locale: 'fr' as const,
    client,
    supplier,
    seesAccount,
    ordering: { state: ordering, minimumHt: MINIMUM_HT },
  });
  const inside = <T>(answer: T): T => {
    if (!isIn) throw new MockProblem('auth.unauthenticated');
    return answer;
  };
  const find = (orderId: string): Order => {
    const order = placed.find((item) => item.id === orderId);
    if (!order) throw new MockProblem('resource.not_found');
    return order;
  };
  return [
    route(session.front, ({ query }) => {
      if (query.tenant !== supplier.tenant) throw new MockProblem('resource.not_found');
      return supplier;
    }),
    route(session.login, ({ body }) => {
      if (body.password === 'faux') throw new MockProblem('auth.invalid_credentials');
      isIn = true;
      return me();
    }),
    route(session.readInvitation, ({ body }) => {
      if (body.token.startsWith('x')) throw new MockProblem('portal.invitation_invalid');
      return { ...me(), isReset: false };
    }),
    route(session.acceptInvitation, () => {
      isIn = true;
      return me();
    }),
    route(session.me, () => inside(me())),
    route(session.setLocale, () => null),
    route(session.changePassword, ({ body }) => {
      if (body.current === 'faux') {
        throw new MockProblem('request.invalid', {
          fields: [{ path: 'current', code: 'password.incorrect' }],
        });
      }
      return null;
    }),
    route(session.logout, () => {
      isIn = false;
      return null;
    }),
    route(catalog.families, () => inside({ items: families })),
    route(catalog.usual, () =>
      inside({ items: [0, 3, 6].flatMap((index) => products[index] ?? []) }),
    ),
    route(catalog.products, ({ query }) => {
      const under = families
        .filter((item) => [item.id, item.parentId].includes(query.familyId ?? ''))
        .map((item) => item.id);
      const text = query.q?.toLowerCase() ?? '';
      return inside({
        items: products.filter(
          (item) =>
            (query.familyId === undefined || under.includes(item.familyId ?? '')) &&
            `${item.name} ${item.nameAr} ${item.sku}`.toLowerCase().includes(text),
        ),
        nextCursor: null,
      });
    }),
    route(orders.quote, ({ body }) => inside(price(body.lines))),
    route(orders.place, ({ body }) => {
      const quote = price(body.lines);
      const total = add(quote.totals.ttc, quote.totals.deposits);
      if (compare(total, body.expectedTotal) !== 0) {
        throw new MockProblem('portal.total_changed', {
          params: { expected: body.expectedTotal, actual: total },
        });
      }
      const order = {
        ...sample('SENT', 'P-9RT4', TODAY, []),
        lineCount: quote.lines.length,
        totalTtc: quote.totals.ttc,
        totals: quote.totals,
        yourReference: body.yourReference ?? null,
        note: body.note ?? null,
        deliveryAddress: body.deliveryAddress ?? null,
        lines: quote.lines.map((line) => ({
          ...line,
          isFree: false,
          asked: null,
          delivered: null,
        })),
      };
      placed.unshift(order);
      return order;
    }),
    route(orders.list, () => inside({ items: placed, nextCursor: null })),
    route(orders.get, ({ params }) => inside(find(params.id))),
    route(orders.cancel, ({ params }) =>
      Object.assign(find(params.id), { state: 'CANCELLED', canCancel: false }),
    ),
    route(account.summary, () =>
      inside({
        asOf: TODAY,
        totalDue: '231530.5000',
        invoiced: '195130.5000',
        uninvoiced: '36400.0000',
        overdue: '46420.5000',
        checks: '50000.0000',
        credit: { limit: '500000.0000', available: '218469.5000' },
        open: [
          {
            invoiceId: invoices[1]?.id ?? null,
            reference: 'FAC/2026/000802',
            date: '2026-12-02',
            dueDate: '2026-12-17',
            daysOverdue: 9,
            amount: '96420.5000',
            left: '46420.5000',
          },
          {
            invoiceId: invoices[0]?.id ?? null,
            reference: 'FAC/2026/000871',
            date: '2026-12-23',
            dueDate: '2027-01-07',
            daysOverdue: 0,
            amount: '148710.0000',
            left: '148710.0000',
          },
        ],
      }),
    ),
    route(account.invoices, () => inside({ items: invoices, nextCursor: null })),
    route(account.invoiceFile, () => ({
      name: 'FAC-2026-000871.pdf',
      mimeType: 'application/pdf',
      bytes: new TextEncoder().encode('%PDF-1.4 sample'),
    })),
    route(account.statement, ({ query }) =>
      inside({
        ...query,
        openingBalance: '46300.0000',
        totalDebit: '457430.5000',
        totalCredit: '308600.0000',
        closingBalance: '195130.5000',
        uninvoicedDeliveries: '36400.0000',
        totalDue: '231530.5000',
        lines: [
          entry('2026-11-14', 'FACTURE', 'FAC/2026/000745', '212300.0000', '0.0000', '258600.0000'),
          entry('2026-11-20', 'PAYMENT', 'REC/2026/000512', '0.0000', '255360.0000', '3240.0000'),
          entry('2026-11-28', 'AVOIR', 'AV/2026/000031', '0.0000', '3240.0000', '0.0000'),
          entry('2026-12-02', 'FACTURE', 'FAC/2026/000802', '96420.5000', '0.0000', '96420.5000'),
          entry('2026-12-19', 'PAYMENT', 'REC/2026/000588', '0.0000', '50000.0000', '46420.5000'),
          entry('2026-12-23', 'FACTURE', 'FAC/2026/000871', '148710.0000', '0.0000', '195130.5000'),
        ],
      }),
    ),
  ];
}
const entry = (
  date: string,
  kind: 'FACTURE' | 'PAYMENT' | 'AVOIR',
  reference: string,
  debit: string,
  credit: string,
  balance: string,
) => ({ date, dueDate: null, kind, reference, debit, credit, balance });

/** `?etat=ferme|bloque|deconnecte`, and `?compte=non` for a person who may not see the balance. */
export function installMock(): void {
  const params = new URLSearchParams(location.search);
  const state = params.get('etat') ?? '';
  const answer = createMockFetch(
    mockRoutes({
      signedIn: state !== 'deconnecte',
      ordering: state === 'ferme' ? 'CLOSED' : state === 'bloque' ? 'BLOCKED' : 'OPEN',
      seesAccount: params.get('compte') !== 'non',
    }),
    { delayMs: 150 },
  );
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    return url.pathname.startsWith('/portal/') ? answer(input, init) : real(input, init);
  };
}
