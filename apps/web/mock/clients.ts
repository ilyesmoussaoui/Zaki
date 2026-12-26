import { api, type ResponseOf } from '@zaki/contracts';
import { route } from '@zaki/ui/testing';
import { add, isPositive, subtract, sum } from '../src/decimal.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import type { z } from 'zod';
import { CLIENTS, day, TODAY, type SampleClient } from './world.js';

type ClientVerification = z.infer<typeof api.verification>;
type StatementLine = z.infer<typeof api.statementLine>;

export function exposureOf(client: SampleClient): api.Exposure {
  const total = sum([client.balance, client.uninvoiced, client.checks]);
  const limit = client.creditPolicy === 'UNLIMITED' ? null : client.creditLimit;
  return {
    limit,
    balance: client.balance,
    uninvoiced: client.uninvoiced,
    checks: client.checks,
    total,
    available: limit === null ? null : subtract(limit, total),
  };
}
export const clientOf = (id: string): SampleClient => found(CLIENTS.find((item) => item.id === id));
export const full = (client: SampleClient): api.Client => ({
  ...client,
  exposure: exposureOf(client),
});

/** Sample debts: what a client owes, split over a few invoices. */
export function openItemsOf(client: SampleClient) {
  if (!isPositive(client.balance)) return [];
  const old = client.isBlocked ? 74 : 12;
  const share = (part: bigint) => `${(BigInt(client.balance.split('.')[0] ?? '0') * part) / 100n}`;
  const first = share(45n);
  const second = share(35n);
  const parts: [string, number][] = [
    [first, old],
    [second, client.isBlocked ? 41 : -8],
    [subtract(client.balance, add(first, second)), -21],
  ];
  const serial = Number(client.code.slice(1));
  return parts.map(([amount, late], index) => ({
    entryId: `01940000-0000-7000-9000-${client.code.slice(1).padStart(8, '0')}${index}000`,
    kind: 'FACTURE' as const,
    reference: `FA-${TODAY.slice(0, 4)}-${String(380 + serial * 7 + index * 3).padStart(6, '0')}`,
    salesDocumentId: null,
    date: day(-late - 30),
    dueDate: day(-late),
    daysOverdue: Math.max(0, late),
    amount,
    settled: '0',
    remaining: amount,
  }));
}

const buckets = (client: SampleClient): api.AgingBuckets => {
  const items = openItemsOf(client);
  const within = (from: number, to: number) =>
    sum(
      items
        .filter(({ daysOverdue }) => daysOverdue >= from && daysOverdue <= to)
        .map(({ remaining }) => remaining),
    );
  return {
    notDue: within(0, 0),
    d0to30: within(1, 30),
    d31to60: within(31, 60),
    d61to90: within(61, 90),
    over90: within(91, 9999),
    unallocated: isPositive(client.balance) ? '0' : client.balance,
    total: client.balance,
  };
};

const contactsFrom = (
  list: z.input<typeof api.clients.create.body>['contacts'] = [],
): api.Client['contacts'] =>
  list.map((item) => ({
    id: uuid(),
    fullName: item.fullName,
    jobTitle: item.jobTitle ?? null,
    phone: item.phone ?? null,
    email: item.email ?? null,
    isPrimary: item.isPrimary ?? false,
  }));

const checksDone = new Map<string, ClientVerification[]>();
type Exemption = ResponseOf<typeof api.clients.taxExemptions>['items'][number];
const exemptions = new Map<string, Exemption[]>();

const verificationsOf = (client: SampleClient): ClientVerification[] => {
  const known = checksDone.get(client.id);
  if (known) return known;
  const first: ClientVerification[] = (['RC', 'NIF'] as const).flatMap((kind) =>
    client.verification[kind === 'RC' ? 'rc' : 'nif'] === 'UNVERIFIED'
      ? []
      : [
          {
            id: uuid(),
            kind,
            checkedValue: (kind === 'RC' ? client.rc : client.nif) ?? '',
            status: 'VERIFIED' as const,
            checkedAt: `${day(kind === 'NIF' && client.verification.nif === 'STALE' ? -412 : -96)}T09:12:00.000Z`,
            checkedBy: 'Nadia Ouali',
            method: kind === 'RC' ? 'sidjilcom.cnrc.dz' : 'nif.mfdgi.gov.dz',
            proofFileId: null,
            note: null,
            isCurrent: true,
          },
        ],
  );
  checksDone.set(client.id, first);
  return first;
};

export const clients: MockArea = () => [
  route(api.clients.list, ({ query }) =>
    page(
      CLIENTS.filter(
        (item) =>
          matches(
            query.q,
            item.code,
            item.legalName,
            item.legalNameAr,
            item.nif,
            item.rc,
            item.phone,
          ) &&
          (!query.verification ||
            item.verification.rc !== 'VERIFIED' ||
            item.verification.nif !== 'VERIFIED') &&
          (!query.wilayaCode || item.wilayaCode === query.wilayaCode) &&
          (query.state === 'ARCHIVED'
            ? item.archivedAt !== null
            : item.archivedAt === null &&
              (!query.state || (query.state === 'BLOCKED') === item.isBlocked)),
      ).map(full),
    ),
  ),
  route(api.clients.get, ({ params }) => full(clientOf(params.id))),
  route(api.clients.create, ({ body }) => {
    const created: SampleClient = {
      ...clientOf(CLIENTS[0]?.id ?? ''),
      id: uuid(),
      code: body.code ?? `C${String(CLIENTS.length + 1).padStart(5, '0')}`,
      kind: body.kind ?? 'COMPANY',
      legalName: body.legalName,
      legalNameAr: body.legalNameAr ?? null,
      tradeName: body.tradeName ?? null,
      legalForm: body.legalForm ?? null,
      rc: body.rc ?? null,
      nif: body.nif ?? null,
      nis: body.nis ?? null,
      ai: body.ai ?? null,
      address: body.address ?? null,
      wilayaCode: body.wilayaCode ?? null,
      commune: null,
      phone: body.phone ?? null,
      email: body.email ?? null,
      notes: body.notes ?? null,
      contacts: contactsFrom(body.contacts),
      priceTierId: body.priceTierId ?? null,
      paymentTermDays: body.paymentTermDays ?? 0,
      isRegular: body.isRegular ?? false,
      creditLimit: body.creditLimit ?? '0',
      creditPolicy: body.creditPolicy ?? 'INHERIT',
      maxOverdueDays: body.maxOverdueDays ?? null,
      verification: { rc: 'UNVERIFIED', nif: 'UNVERIFIED' },
      warnings: [],
      balance: '0',
      uninvoiced: '0',
      checks: '0',
      version: 1,
    };
    CLIENTS.push(created);
    return full(created);
  }),
  route(api.clients.update, ({ params, body }) => {
    const client = clientOf(params.id);
    const { version: _version, contacts, ...changes } = body;
    const verification = {
      rc:
        'rc' in changes && changes.rc !== client.rc
          ? ('UNVERIFIED' as const)
          : client.verification.rc,
      nif:
        'nif' in changes && changes.nif !== client.nif
          ? ('UNVERIFIED' as const)
          : client.verification.nif,
    };
    if (contacts) client.contacts = contactsFrom(contacts);
    Object.assign(client, changes, { verification, version: client.version + 1 });
    return full(client);
  }),
  route(api.clients.block, ({ params, body }) => {
    const client = clientOf(params.id);
    Object.assign(client, {
      isBlocked: true,
      blockedReason: body.reason,
      version: client.version + 1,
    });
    return full(client);
  }),
  route(api.clients.unblock, ({ params }) => {
    const client = clientOf(params.id);
    Object.assign(client, {
      isBlocked: false,
      blockedReason: null,
      flaggedForBouncedCheck: false,
      version: client.version + 1,
    });
    return full(client);
  }),
  route(api.clients.setOpeningBalance, ({ params, body }) => {
    const client = clientOf(params.id);
    client.balance = add(client.balance, body.amount);
    return exposureOf(client);
  }),
  route(api.clients.archive, ({ params }) => {
    clientOf(params.id).archivedAt = new Date().toISOString();
    return null;
  }),
  route(api.clients.aging, ({ params }) => ({
    asOf: TODAY,
    buckets: buckets(clientOf(params.id)),
  })),
  route(api.clients.openItems, ({ params }) => ({ items: openItemsOf(clientOf(params.id)) })),
  route(api.clients.statement, ({ params, query }) => {
    const client = clientOf(params.id);
    const items = openItemsOf(client).toSorted((a, b) => a.date.localeCompare(b.date));
    const paid = '186400';
    let balance = paid;
    const lines: StatementLine[] = [];
    const line = (
      date: string,
      kind: StatementLine['kind'],
      reference: string,
      debit: string,
      credit: string,
    ) => {
      balance = add(balance, subtract(debit, credit));
      lines.push({
        id: uuid(),
        date,
        dueDate: null,
        kind,
        reference,
        label: null,
        debit,
        credit,
        balance,
        salesDocumentId: null,
        paymentId: null,
      });
    };
    items.forEach((item, index) => {
      line(item.date, 'FACTURE', item.reference, item.amount, '0');
      if (index === 0) line(item.dueDate, 'PAYMENT', 'RC-2026-000218', '0', paid);
    });
    lines.sort((a, b) => a.date.localeCompare(b.date));
    balance = paid;
    for (const item of lines) {
      balance = add(balance, subtract(item.debit, item.credit));
      item.balance = balance;
    }
    return {
      clientId: client.id,
      from: query.from,
      to: query.to,
      openingBalance: paid,
      totalDebit: sum(lines.map(({ debit }) => debit)),
      totalCredit: sum(lines.map(({ credit }) => credit)),
      closingBalance: balance,
      uninvoicedDeliveries: client.uninvoiced,
      totalDue: add(balance, client.uninvoiced),
      lines,
    };
  }),
  route(api.clients.verifications, ({ params }) => ({
    items: verificationsOf(clientOf(params.id)),
  })),
  route(api.clients.verify, ({ params, body }) => {
    const client = clientOf(params.id);
    const done: ClientVerification = {
      id: uuid(),
      kind: body.kind,
      checkedValue: body.checkedValue,
      status: body.status,
      checkedAt: new Date().toISOString(),
      checkedBy: 'Karim Benali',
      method: body.method,
      proofFileId: null,
      note: body.note ?? null,
      isCurrent: true,
    };
    verificationsOf(client).unshift(done);
    if (body.kind === 'RC' || body.kind === 'NIF') {
      client.verification = {
        ...client.verification,
        [body.kind === 'RC' ? 'rc' : 'nif']: body.status,
      };
    }
    return done;
  }),
  route(api.clients.taxExemptions, ({ params }) => ({ items: exemptions.get(params.id) ?? [] })),
  route(api.clients.addTaxExemption, ({ params, body }) => {
    const id = uuid();
    exemptions.set(params.id, [
      { id, ...body, fileId: body.fileId ?? null },
      ...(exemptions.get(params.id) ?? []),
    ]);
    return { id };
  }),
  route(api.receivables.aging, ({ query }) => {
    const rows = CLIENTS.filter(
      ({ balance, uninvoiced }) => isPositive(balance) || isPositive(uninvoiced),
    )
      .map((client) => ({
        clientId: client.id,
        code: client.code,
        legalName: client.legalName,
        legalNameAr: client.legalNameAr,
        phone: client.phone,
        oldestDueDate:
          openItemsOf(client)
            .map(({ dueDate }) => dueDate)
            .sort()[0] ?? null,
        buckets: {
          ...buckets(client),
          uninvoicedDeliveries: client.uninvoiced,
          totalDue: add(client.balance, client.uninvoiced),
        },
        checks: client.checks,
      }))
      .filter(
        ({ buckets: b }) =>
          query.onlyOverdue === 'false' ||
          isPositive(sum([b.d0to30, b.d31to60, b.d61to90, b.over90])),
      );
    const total = (key: keyof api.DebtBuckets) => sum(rows.map((row) => row.buckets[key]));
    return {
      asOf: TODAY,
      totals: {
        notDue: total('notDue'),
        d0to30: total('d0to30'),
        d31to60: total('d31to60'),
        d61to90: total('d61to90'),
        over90: total('over90'),
        unallocated: total('unallocated'),
        total: total('total'),
        uninvoicedDeliveries: total('uninvoicedDeliveries'),
        totalDue: total('totalDue'),
      },
      items: rows,
      nextCursor: null,
    };
  }),
];
