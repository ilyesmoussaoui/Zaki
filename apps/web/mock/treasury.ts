import { api } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import {
  add,
  compare,
  isNegative,
  isPositive,
  isZero,
  multiply,
  negate,
  subtract,
  sum,
} from '../src/decimal.js';
import { openItemsOf } from './clients.js';
import { files } from './company.js';
import { found, page, uuid, type Answer, type MockArea } from './kit.js';
import { PURCHASES, SUPPLIERS } from './purchasing.js';
import {
  ACCOUNTS,
  at,
  BANK,
  CASH,
  CASH_BLIDA,
  CLIENTS,
  day,
  PORTFOLIO,
  sampleStamp,
  TODAY,
} from './world.js';

/** Money that moves: every figure on the treasury pages comes from here. */

type Payment = Answer<typeof api.payments.get>;
type Movement = Answer<typeof api.treasuryMovements.list>['items'][number];
type CheckDetail = Answer<typeof api.checks.get>;
type Expense = Answer<typeof api.expenses.get>;
type Planned = Answer<typeof api.paymentSchedules.list>['items'][number];
type Closing = Answer<typeof api.dailyClosings.get>;
type Preview = Answer<typeof api.dailyClosings.preview>;
type Debt = Answer<typeof api.payments.openItems>['items'][number];
type Side = 'CUSTOMER' | 'SUPPLIER';
type Account = api.TreasuryAccount;

const YEAR = TODAY.slice(0, 4);
const HASH = 'c41be07a55d29f18'.repeat(4);
const CASHIER = 'Yasmine Rezig';
let sequence = 9120;
let serial = 1180;

const PAYMENTS: Payment[] = [];
const MOVEMENTS: Movement[] = [];
const CHECKS: CheckDetail[] = [];
const EXPENSES: Expense[] = [];
const PLANS: Planned[] = [];
const CLOSINGS: Closing[] = [];
/** What was settled since the start, by debt. */
const SETTLED = new Map<string, string>();

const accountOf = (id: string | undefined): Account =>
  found(ACCOUNTS.find((item) => item.id === id));
const partnerOf = (id: string) => {
  const client = CLIENTS.find((item) => item.id === id);
  const partner = client ?? found(SUPPLIERS.find((item) => item.id === id));
  return { id: partner.id, code: partner.code, name: partner.legalName };
};

const daysLate = (due: string | null) =>
  due === null ? 0 : Math.max(0, (Date.parse(TODAY) - Date.parse(due)) / 86_400_000);
function debtsOf(partnerId: string, side: Side): Debt[] {
  const client = CLIENTS.find((item) => item.id === partnerId);
  const debts: Debt[] =
    side === 'CUSTOMER' && client
      ? openItemsOf(client).map((item) => ({
          entryId: item.entryId,
          documentId: item.salesDocumentId,
          reference: item.reference,
          date: item.date,
          dueDate: item.dueDate,
          overdueDays: item.daysOverdue,
          total: item.amount,
          left: item.remaining,
        }))
      : PURCHASES.filter(
          (doc) =>
            doc.supplierId === partnerId &&
            doc.type === 'FACTURE_FOURNISSEUR' &&
            doc.status === 'VALIDATED',
        ).map((doc) => ({
          entryId: doc.id,
          documentId: doc.id,
          reference: doc.number,
          date: doc.issueDate,
          dueDate: doc.dueDate,
          overdueDays: daysLate(doc.dueDate),
          total: doc.netPayable,
          left: subtract(doc.netPayable, doc.settledAmount),
        }));
  return debts
    .map((debt) => ({ ...debt, left: subtract(debt.left, SETTLED.get(debt.entryId) ?? '0') }))
    .filter(({ left }) => isPositive(left))
    .toSorted((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
}

interface Part {
  mode: api.PaymentMethod;
  accountId?: string | undefined;
  reference?: string | undefined;
  amount?: string | undefined;
  tendered?: string | undefined;
  instrument?: { bankName: string; issuedOn: string; dueDate: string } | undefined;
}
type Allocate = 'OLDEST_FIRST' | 'NONE' | { entryId: string; amount: string }[];

/** Settles debts in turn, never more than there is. */
function shareOut(money: string, debts: readonly Debt[], allocate: Allocate) {
  let left = money;
  const wishes =
    allocate === 'NONE'
      ? []
      : allocate === 'OLDEST_FIRST'
        ? debts.map((debt) => ({ entryId: debt.entryId, amount: debt.left }))
        : allocate;
  const allocations: { entryId: string; amount: string }[] = [];
  for (const wish of wishes) {
    if (!isPositive(left)) break;
    const amount = compare(wish.amount, left) > 0 ? left : wish.amount;
    left = subtract(left, amount);
    allocations.push({ entryId: wish.entryId, amount });
  }
  return { allocations, unallocated: left };
}

function quote(
  partnerId: string,
  parts: readonly Part[],
  allocate: Allocate,
  side: Side,
): Answer<typeof api.payments.quoteReceipt> {
  const priced = parts.map((part) => {
    if (part.tendered !== undefined) {
      const amount = subtract(part.tendered, sampleStamp(part.tendered));
      const stampDuty = subtract(part.tendered, amount);
      return { mode: part.mode, amount, stampDuty, total: part.tendered, change: '0' };
    }
    const amount = part.amount ?? '0';
    const stampDuty = part.mode === 'CASH' && side === 'CUSTOMER' ? sampleStamp(amount) : '0';
    return { mode: part.mode, amount, stampDuty, total: add(amount, stampDuty), change: '0' };
  });
  const amount = sum(priced.map((part) => part.amount));
  const cash = priced.some(({ mode }) => mode === 'CASH');
  const shared = shareOut(amount, debtsOf(partnerId, side), allocate);
  const debts = debtsOf(partnerId, side);
  const big = shared.allocations
    .map(({ entryId }) => debts.find((debt) => debt.entryId === entryId))
    .find((debt) => debt && compare(debt.total, '100000') > 0);
  const client = CLIENTS.find((item) => item.id === partnerId);
  return {
    parts: priced,
    amount,
    stampDuty: sum(priced.map((part) => part.stampDuty)),
    total: sum(priced.map((part) => part.total)),
    ...shared,
    warnings: [
      ...(client?.flaggedForBouncedCheck ? [{ code: 'BOUNCED_CHECK_CLIENT' as const }] : []),
      ...(side === 'SUPPLIER' && cash && big?.documentId
        ? [
            {
              code: 'CASH_OVER_LIMIT' as const,
              documentId: big.documentId,
              reference: big.reference,
              documentTotal: big.total,
              limit: '100000',
            },
          ]
        : []),
    ],
  };
}

const PREFIX: Record<Payment['kind'], string> = {
  CUSTOMER_RECEIPT: 'RC',
  CUSTOMER_REFUND: 'RB',
  SUPPLIER_PAYMENT: 'PF',
  SUPPLIER_REFUND: 'RF',
  EXPENSE: 'DP',
};
const SIGN: Record<Payment['kind'], 'IN' | 'OUT'> = {
  CUSTOMER_RECEIPT: 'IN',
  CUSTOMER_REFUND: 'OUT',
  SUPPLIER_PAYMENT: 'OUT',
  SUPPLIER_REFUND: 'IN',
  EXPENSE: 'OUT',
};

function move(
  account: Account,
  kind: Movement['kind'],
  direction: 'IN' | 'OUT',
  amount: string,
  label: string,
  extra: Partial<Movement> = {},
): Movement {
  account.balance =
    direction === 'IN' ? add(account.balance, amount) : subtract(account.balance, amount);
  const made: Movement = {
    id: uuid(),
    accountId: account.id,
    accountName: account.name,
    kind,
    direction,
    mode: account.kind === 'CASHBOX' ? 'CASH' : 'BANK_TRANSFER',
    amount,
    stampDuty: '0',
    balanceAfter: account.balance,
    date: TODAY,
    occurredAt: new Date().toISOString(),
    label,
    reference: null,
    paymentId: null,
    instrumentId: null,
    closingId: null,
    reversesId: null,
    createdBy: CASHIER,
    sequenceNo: String((sequence += 1)),
    recordHash: HASH,
    ...extra,
  };
  MOVEMENTS.unshift(made);
  return made;
}

/** A payment and the money it moves. `quiet` leaves balances alone: they already hold the past. */
function pay(
  kind: Payment['kind'],
  partnerId: string | null,
  part: Part,
  figures: { amount: string; stampDuty: string },
  extra: Partial<Payment> & { date?: string; quiet?: boolean } = {},
): Payment {
  const { quiet = false, date = TODAY, ...rest } = extra;
  const account =
    part.instrument && kind === 'CUSTOMER_RECEIPT' ? PORTFOLIO : accountOf(part.accountId);
  const total = add(figures.amount, figures.stampDuty);
  const partner = partnerId ? partnerOf(partnerId) : null;
  const made: Payment = {
    id: uuid(),
    number: `${PREFIX[kind]}-${YEAR}-${String((serial += 1)).padStart(6, '0')}`,
    kind,
    direction: SIGN[kind],
    partner,
    groupId: null,
    accountId: account.id,
    accountName: account.name,
    mode: part.mode,
    date,
    amount: figures.amount,
    stampDuty: figures.stampDuty,
    stampCredit: '0',
    total,
    reference: part.reference ?? null,
    unallocated: figures.amount,
    reversed: false,
    stamp: null,
    allocations: [],
    instrumentId: null,
    expenseId: null,
    refundOfId: null,
    cashLimitReason: null,
    notes: null,
    createdBy: CASHIER,
    validatedAt: date === TODAY ? new Date().toISOString() : at(-1, '15:20'),
    sequenceNo: String((sequence += 1)),
    recordHash: HASH,
    ...rest,
  };
  if (part.instrument) {
    const check = newCheck(
      made,
      part.instrument,
      kind === 'CUSTOMER_RECEIPT' ? 'RECEIVED' : 'ISSUED',
    );
    made.instrumentId = check.id;
  }
  PAYMENTS.unshift(made);
  const before = account.balance;
  move(account, kind, SIGN[kind], total, partner?.name ?? made.notes ?? '', {
    mode: part.mode,
    stampDuty: figures.stampDuty,
    reference: made.number,
    paymentId: made.id,
    date,
    occurredAt: made.validatedAt,
  });
  if (quiet) account.balance = before;
  return made;
}

const NEXT: Record<
  CheckDetail['direction'],
  Partial<Record<CheckDetail['status'], CheckDetail['status'][]>>
> = {
  RECEIVED: {
    RECU: ['REMIS_EN_BANQUE', 'ENDOSSE', 'RESTITUE', 'ANNULE'],
    REMIS_EN_BANQUE: ['ENCAISSE', 'IMPAYE'],
    ENDOSSE: ['IMPAYE'],
    IMPAYE: ['REMIS_EN_BANQUE', 'RESTITUE'],
  },
  ISSUED: { RECU: ['ENCAISSE', 'IMPAYE', 'ANNULE'] },
};
function newCheck(
  payment: Payment,
  paper: { bankName: string; issuedOn: string; dueDate: string },
  direction: CheckDetail['direction'],
): CheckDetail {
  const check: CheckDetail = {
    id: uuid(),
    kind: payment.mode === 'DRAFT' ? 'EFFET' : 'CHEQUE',
    direction,
    status: 'RECU',
    number: payment.reference ?? '',
    bankName: paper.bankName,
    drawerName: direction === 'RECEIVED' ? (payment.partner?.name ?? null) : null,
    partner: found(payment.partner ?? undefined),
    amount: payment.amount,
    issuedOn: paper.issuedOn,
    dueDate: paper.dueDate,
    depositAccountId: null,
    depositSlipNo: null,
    endorsedTo: null,
    bouncedCount: 0,
    paymentId: payment.id,
    settles: payment.allocations.map(({ documentId, reference }) => ({ documentId, reference })),
    nextStatuses: NEXT[direction].RECU ?? [],
    version: 1,
    drawerRib: null,
    scanFileId: null,
    events: [
      {
        id: uuid(),
        from: null,
        to: 'RECU',
        date: payment.date,
        at: payment.validatedAt,
        reason: null,
        bankFee: null,
        by: CASHIER,
      },
    ],
  };
  CHECKS.push(check);
  return check;
}
function step(
  check: CheckDetail,
  to: CheckDetail['status'],
  { date = TODAY, reason = null as string | null, bankFee = null as string | null } = {},
): CheckDetail {
  if (!check.nextStatuses.includes(to)) throw new MockProblem('resource.invalid_state');
  check.events.push({
    id: uuid(),
    from: check.status,
    to,
    date,
    at: date === TODAY ? new Date().toISOString() : `${date}T10:05:00.000Z`,
    reason,
    bankFee,
    by: CASHIER,
  });
  check.status = to;
  check.nextStatuses = NEXT[check.direction][to] ?? [];
  if (to === 'IMPAYE') check.bouncedCount += 1;
  check.version += 1;
  return check;
}
const checkOf = (id: string, version?: number): CheckDetail => {
  const check = found(CHECKS.find((item) => item.id === id));
  if (version !== undefined && check.version !== version) {
    throw new MockProblem('resource.version_conflict');
  }
  return check;
};

const CATEGORIES: Answer<typeof api.expenseCategories.list>['items'] = (
  [
    ['CARBURANT', 'Carburant', 'وقود', '607'],
    ['LOYER', 'Loyer', 'إيجار', '613'],
    ['ENTRETIEN', 'Entretien et réparations', 'صيانة وإصلاح', '615'],
    ['TELECOM', 'Téléphone et Internet', 'هاتف وإنترنت', '626'],
    ['BUREAU', 'Fournitures de bureau', 'لوازم مكتبية', null],
    ['COMMISSION', 'Commissions sur ventes', 'عمولات على المبيعات', '622'],
  ] as const
).map(([code, nameFr, nameAr, glAccountCode]) => ({
  id: uuid(),
  code,
  nameFr,
  nameAr,
  parentId: null,
  glAccountCode,
  archived: false,
}));

function spend(
  categoryIndex: number,
  label: string,
  ht: string,
  { tva = '0', account = CASH, date = TODAY, quiet = false } = {},
): Expense {
  const category = found(CATEGORIES[categoryIndex]);
  return addExpense(
    { id: category.id, code: category.code, nameFr: category.nameFr, nameAr: category.nameAr },
    label,
    { ht, tva, code: isZero(tva) ? null : 'N19', deductible: false },
    { mode: account.kind === 'CASHBOX' ? 'CASH' : 'BANK_TRANSFER', accountId: account.id },
    { date, quiet },
  );
}
function addExpense(
  category: Expense['category'],
  label: string,
  tax: { ht: string; tva: string; code: string | null; deductible: boolean },
  part: Part,
  {
    date = TODAY,
    quiet = false,
    partnerId = null as string | null,
    receiptFileId = null as string | null,
  } = {},
): Expense {
  const total = add(tax.ht, tax.tva);
  const payment = pay(
    'EXPENSE',
    partnerId,
    part,
    { amount: total, stampDuty: '0' },
    { date, quiet, unallocated: '0', notes: label },
  );
  const made: Expense = {
    id: uuid(),
    date,
    category,
    partner: partnerId ? partnerOf(partnerId) : null,
    label,
    amountHt: tax.ht,
    tvaCode: tax.code,
    tvaAmount: tax.tva,
    tvaDeductible: tax.deductible,
    amountTtc: total,
    receiptFileId,
    payment: {
      id: payment.id,
      number: payment.number,
      accountId: payment.accountId,
      accountName: payment.accountName,
      mode: payment.mode,
      reference: payment.reference,
      reversed: false,
    },
    createdBy: CASHIER,
  };
  payment.expenseId = made.id;
  EXPENSES.unshift(made);
  return made;
}

/** The figures of one drawer since its last count. */
function preview(account: Account): Preview {
  const businessDate = account.overdueClosing ?? TODAY;
  const today = MOVEMENTS.filter(
    (item) => item.accountId === account.id && item.date === businessDate && !item.closingId,
  );
  const kinds = [...new Set(today.map(({ kind }) => kind))];
  const cash = kinds.map((kind) => {
    const moves = today.filter((item) => item.kind === kind);
    const total = (direction: 'IN' | 'OUT') =>
      sum(moves.filter((item) => item.direction === direction).map(({ amount }) => amount));
    return { kind, count: moves.length, in: total('IN'), out: total('OUT') };
  });
  const stamped = today.filter(({ stampDuty }) => !isZero(stampDuty));
  const totalIn = sum(cash.map((item) => item.in));
  const totalOut = sum(cash.map((item) => item.out));
  const last = CLOSINGS.find(({ accountId }) => accountId === account.id);
  const number = Number(last?.zNumber ?? '357') + 1;
  return {
    accountId: account.id,
    accountName: account.name,
    zNumber: String(number).padStart(4, '0'),
    businessDate,
    coversFrom: businessDate,
    opening: subtract(add(account.balance, totalOut), totalIn),
    cash,
    stampDuty: { count: stamped.length, amount: sum(stamped.map(({ stampDuty }) => stampDuty)) },
    totalIn,
    totalOut,
    expected: account.balance,
    otherMethods: [
      { mode: 'CHECK', count: 6, amount: '1204600' },
      { mode: 'BANK_TRANSFER', count: 2, amount: '880000' },
      { mode: 'CARD', count: 4, amount: '61240' },
    ],
    sales: {
      invoices: 28,
      avoirs: 1,
      ht: '2310480',
      tva: [
        { code: 'N19', rate: '19', base: '2111717.9', amount: '401226.4' },
        { code: 'R9', rate: '9', base: '198780', amount: '17890.2' },
      ],
      ttc: '2729596.6',
      invoicedTtc: '2736451',
      avoirTtc: '6854.4',
    },
    series: [
      { code: 'FA', first: `FA-${YEAR}-000389`, last: `FA-${YEAR}-000416` },
      { code: 'AV', first: `AV-${YEAR}-000018`, last: `AV-${YEAR}-000018` },
    ],
    runningTotal: '418206114.2',
    firstSequenceNo: today.at(-1)?.sequenceNo ?? null,
    lastSequenceNo: today[0]?.sequenceNo ?? null,
    denominations: [...api.DENOMINATIONS],
    rounding: roundingOf(today),
    canClose: account.lastClosedOn !== businessDate,
  };
}
/** The centimes of the day: what nobody could hand over, or give back. */
function roundingOf(moves: typeof MOVEMENTS): Preview['rounding'] {
  const parts = moves.flatMap(({ amount, direction }) => {
    const above = `0.${amount.split('.')[1] ?? '0'}`;
    if (isZero(above)) return [];
    const below = subtract('1', above);
    return [
      direction === 'IN' ? { missing: above, extra: below } : { missing: below, extra: above },
    ];
  });
  return {
    missing: sum(parts.map(({ missing }) => missing)),
    extra: sum(parts.map(({ extra }) => extra)),
  };
}
function seal(account: Account, counts: Closing['counts'], extra: Partial<Closing> = {}): Closing {
  const { denominations: _, canClose: __, rounding: ___, ...figures } = preview(account);
  const counted = sum(
    Object.entries(counts ?? {}).map(([coin, count]) => multiply(coin, String(count))),
  );
  const difference = extra.difference ?? subtract(counted, figures.expected);
  const closing: Closing = {
    ...figures,
    id: uuid(),
    counted,
    difference,
    differenceReason: null,
    isRounding: !isZero(difference) && !extra.differenceReason,
    counts,
    closedBy: CASHIER,
    closedAt: new Date().toISOString(),
    sequenceNo: String((sequence += 1)),
    prevHash: HASH,
    recordHash: HASH,
    ...extra,
  };
  CLOSINGS.unshift(closing);
  return closing;
}

function seed() {
  const [first, second, third, fourth, fifth] = CLIENTS.filter(({ balance }) =>
    isPositive(balance),
  );
  const id = (client: { id: string } | undefined) => found(client).id;
  const past = { quiet: true };
  const banks = ['BNA Blida', 'CPA Tizi Ouzou', 'BEA Boufarik', 'BADR Koléa', 'AGB Alger'];
  const people = [first, second, third, fourth, fifth, first, second, third, fourth];
  const dues = [-3, -1, 0, 2, 3, 4, 12, 22, 27];
  const sums = [
    '286200',
    '200000',
    '512400',
    '148250',
    '302000',
    '180000',
    '940000',
    '410500',
    '268400',
  ];
  const numbers = [
    '0048213',
    '7710026',
    '1120984',
    '0093117',
    '5540871',
    '0048777',
    '3381240',
    '0048214',
    '7710031',
  ];
  const receive = (index: number, due: number, amount: string, number: string, settled = true) => {
    const partnerId = id(people[index % people.length]);
    const [debt] = debtsOf(partnerId, 'CUSTOMER');
    const payment = pay(
      'CUSTOMER_RECEIPT',
      partnerId,
      {
        mode: 'CHECK',
        reference: number,
        instrument: {
          bankName: found(banks[index % banks.length]),
          issuedOn: day(-12),
          dueDate: day(due),
        },
      },
      { amount, stampDuty: '0' },
      {
        ...past,
        date: day(-6),
        unallocated: settled ? '0' : amount,
        allocations: settled
          ? [
              {
                entryId: uuid(),
                documentId: null,
                reference: debt?.reference ?? null,
                amount,
                date: day(-6),
              },
            ]
          : [],
      },
    );
    return checkOf(found(payment.instrumentId ?? undefined));
  };
  dues.forEach((due, index) => {
    receive(index, due, found(sums[index]), found(numbers[index]), index !== 5);
  });
  PORTFOLIO.balance = sum(CHECKS.map(({ amount }) => amount));
  for (const [index, amount] of ['640000', '388300', '778000'].entries()) {
    const check = receive(index + 1, -2 + index, amount, `44120${index}7`);
    step(check, 'REMIS_EN_BANQUE', { date: day(-1) });
    Object.assign(check, { depositAccountId: BANK.id, depositSlipNo: '0316' });
  }
  const bad = receive(3, -9, '212000', '0093055');
  step(bad, 'REMIS_EN_BANQUE', { date: day(-7) });
  step(bad, 'IMPAYE', { date: day(-2), reason: 'Provision insuffisante', bankFee: '1200' });
  for (const [index, amount] of ['1450000', '365820', '700000'].entries()) {
    const check = receive(index, -12, amount, `90210${index}4`);
    step(check, 'REMIS_EN_BANQUE', { date: day(-10) });
    step(check, 'ENCAISSE', { date: day(-5) });
  }
  const supplier = found(SUPPLIERS[0]);
  pay(
    'SUPPLIER_PAYMENT',
    supplier.id,
    {
      mode: 'CHECK',
      accountId: BANK.id,
      reference: '7701182',
      instrument: { bankName: BANK.name, issuedOn: day(-3), dueDate: day(9) },
    },
    { amount: '480000', stampDuty: '0' },
    { ...past, date: day(-3), unallocated: '0' },
  );
  pay(
    'CUSTOMER_RECEIPT',
    id(second),
    { mode: 'BANK_TRANSFER', accountId: BANK.id, reference: 'VIR 88120' },
    { amount: '640000', stampDuty: '0' },
    { ...past, date: day(-1), unallocated: '0' },
  );
  spend(1, 'Loyer du dépôt Blida', '180000', { account: BANK, date: day(-4), ...past });
  spend(0, 'Gasoil camion 2', '4550.6', past);
  spend(2, 'Réparation du transpalette', '12000', { tva: '2280', date: day(-2), ...past });
  const cash = (client: { id: string } | undefined, amount: string, advance = '0') =>
    pay(
      'CUSTOMER_RECEIPT',
      id(client),
      { mode: 'CASH', accountId: CASH.id },
      { amount, stampDuty: sampleStamp(amount) },
      { ...past, unallocated: advance },
    );
  cash(third, '84200');
  cash(fourth, '58118');
  cash(first, '120000', '35000');
  // Their balances run up to what each account holds now.
  for (const account of [CASH, BANK, PORTFOLIO, CASH_BLIDA]) {
    let balance = account.balance;
    for (const item of MOVEMENTS.filter(({ accountId }) => accountId === account.id)) {
      item.balanceAfter = balance;
      balance =
        item.direction === 'IN' ? subtract(balance, item.amount) : add(balance, item.amount);
    }
  }
  const [invoice] = debtsOf(supplier.id, 'SUPPLIER');
  const plan = (due: number, amount: string, partnerId = supplier.id) => {
    PLANS.push({
      id: uuid(),
      partner: partnerOf(partnerId),
      purchaseDocumentId: partnerId === supplier.id ? (invoice?.documentId ?? null) : null,
      documentReference: partnerId === supplier.id ? (invoice?.reference ?? null) : null,
      dueDate: day(due),
      overdueDays: Math.max(0, -due),
      amount,
      mode: 'BANK_TRANSFER',
      accountId: BANK.id,
      status: 'PLANNED',
      paymentId: null,
      note: null,
      version: 1,
    });
  };
  plan(-4, '250000');
  plan(6, '320000', found(SUPPLIERS[1]).id);
  plan(26, '250000');
  for (const [back, gap] of [
    [3, '0'],
    [2, '-150'],
    [1, '0'],
  ] as const) {
    seal(
      CASH,
      { '2000': 180, '1000': 48, '500': 9 },
      {
        zNumber: String(358 - back).padStart(4, '0'),
        businessDate: day(-back),
        coversFrom: day(-back),
        closedAt: at(-back, '18:40'),
        expected: subtract('412500', gap),
        difference: gap,
        differenceReason: isZero(gap) ? null : 'Rendu de monnaie en trop sur un reçu',
      },
    );
  }
}
seed();

const inPeriod = (date: string, query: { from?: string | undefined; to?: string | undefined }) =>
  (!query.from || date >= query.from) && (!query.to || date <= query.to);

function settle(payment: Payment, partnerId: string, side: Side, allocate: Allocate) {
  const debts = debtsOf(partnerId, side);
  const { allocations, unallocated } = shareOut(payment.unallocated, debts, allocate);
  for (const { entryId, amount } of allocations) {
    SETTLED.set(entryId, add(SETTLED.get(entryId) ?? '0', amount));
    const debt = found(debts.find((item) => item.entryId === entryId));
    payment.allocations.push({
      entryId,
      documentId: debt.documentId,
      reference: debt.reference,
      amount,
      date: TODAY,
    });
  }
  payment.unallocated = unallocated;
  const check = CHECKS.find(({ id }) => id === payment.instrumentId);
  if (check) {
    check.settles = payment.allocations.map(({ documentId, reference }) => ({
      documentId,
      reference,
    }));
  }
}
function payAll(
  kind: 'CUSTOMER_RECEIPT' | 'SUPPLIER_PAYMENT',
  body: {
    partnerId: string;
    parts: readonly Part[];
    allocate: Allocate;
    notes?: string | undefined;
  },
) {
  const side: Side = kind === 'CUSTOMER_RECEIPT' ? 'CUSTOMER' : 'SUPPLIER';
  const quoted = quote(body.partnerId, body.parts, body.allocate, side);
  const groupId = uuid();
  const payments = body.parts.map((part, index) => {
    const figures = found(quoted.parts[index]);
    const payment = pay(kind, body.partnerId, part, figures, {
      groupId,
      notes: body.notes ?? null,
    });
    settle(payment, body.partnerId, side, body.allocate);
    return payment;
  });
  return { groupId, payments, quote: quoted };
}
const paymentOf = (id: string) => found(PAYMENTS.find((item) => item.id === id));

export const treasury: MockArea = () => [
  route(api.treasuryAccounts.list, ({ query }) => ({
    items: ACCOUNTS.filter(
      (item) =>
        (query.archived === true || !item.archived) && (!query.kind || item.kind === query.kind),
    ),
  })),
  route(api.treasuryAccounts.get, ({ params }) => accountOf(params.id)),
  route(api.treasuryAccounts.create, ({ body }) => {
    if (ACCOUNTS.some(({ code }) => code === body.code)) {
      throw new MockProblem('resource.already_exists', {
        fields: [{ path: 'code', code: 'taken' }],
      });
    }
    const made: Account = {
      ...CASH,
      id: uuid(),
      code: body.code,
      name: body.name,
      nameAr: body.nameAr ?? null,
      kind: body.kind,
      bankName: body.bankName ?? null,
      agency: body.agency ?? null,
      rib: body.rib ?? null,
      allowNegative: body.allowNegative ?? false,
      balance: body.openingBalance ?? '0',
      lastClosedOn: null,
      overdueClosing: null,
      version: 1,
    };
    ACCOUNTS.push(made);
    return made;
  }),
  route(api.treasuryAccounts.update, ({ params, body: { version, ...change } }) => {
    const account = accountOf(params.id);
    if (account.version !== version) throw new MockProblem('resource.version_conflict');
    for (const [key, value] of Object.entries(change)) {
      if (value !== undefined) Object.assign(account, { [key]: value });
    }
    account.version += 1;
    return account;
  }),
  route(api.treasuryAccounts.archive, ({ params }) =>
    Object.assign(accountOf(params.id), { archived: true }),
  ),
  route(api.treasuryMovements.list, ({ query }) =>
    page(
      MOVEMENTS.filter(
        (item) =>
          (!query.accountId || item.accountId === query.accountId) &&
          (!query.direction || item.direction === query.direction) &&
          (!query.kind || item.kind === query.kind) &&
          inPeriod(item.date, query),
      ).toSorted((a, b) => b.date.localeCompare(a.date)),
    ),
  ),
  route(api.treasuryTransfers.create, ({ body }) => {
    const [from, to] = [accountOf(body.fromAccountId), accountOf(body.toAccountId)];
    if (!from.allowNegative && isNegative(subtract(from.balance, body.amount))) {
      throw new MockProblem('treasury.insufficient_funds');
    }
    const extra = { reference: body.reference ?? null };
    return {
      transferId: uuid(),
      out: move(from, 'INTERNAL_TRANSFER', 'OUT', body.amount, to.name, extra),
      in: move(to, 'INTERNAL_TRANSFER', 'IN', body.amount, from.name, extra),
    };
  }),

  route(api.payments.list, ({ query }) =>
    page(
      PAYMENTS.filter(
        (item) =>
          (!query.kind || item.kind === query.kind) &&
          (!query.mode || item.mode === query.mode) &&
          (!query.partnerId || item.partner?.id === query.partnerId) &&
          (!query.accountId || item.accountId === query.accountId) &&
          inPeriod(item.date, query),
      ).toSorted((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)),
    ),
  ),
  route(api.payments.get, ({ params }) => paymentOf(params.id)),
  route(api.payments.openItems, ({ query }) => {
    const items = debtsOf(query.partnerId, query.side);
    return {
      items,
      totalLeft: sum(items.map(({ left }) => left)),
      unallocatedCredit: sum(
        PAYMENTS.filter((item) => item.partner?.id === query.partnerId && !item.reversed).map(
          ({ unallocated }) => unallocated,
        ),
      ),
    };
  }),
  route(api.payments.quoteReceipt, ({ body }) =>
    quote(body.partnerId, body.parts, body.allocate, 'CUSTOMER'),
  ),
  route(api.payments.quoteSupplierPayment, ({ body }) =>
    quote(body.partnerId, body.parts, body.allocate, 'SUPPLIER'),
  ),
  route(api.payments.receive, ({ body }) => payAll('CUSTOMER_RECEIPT', body)),
  route(api.payments.paySupplier, ({ body }) => {
    const { warnings } = quote(body.partnerId, body.parts, body.allocate, 'SUPPLIER');
    if (warnings.some(({ code }) => code === 'CASH_OVER_LIMIT') && !body.cashLimitReason) {
      throw new MockProblem('treasury.cash_limit_reason_required');
    }
    const answer = payAll('SUPPLIER_PAYMENT', body);
    for (const payment of answer.payments) payment.cashLimitReason = body.cashLimitReason ?? null;
    return answer;
  }),
  route(api.payments.refund, ({ body }) => {
    const origin = body.refundOfId ? paymentOf(body.refundOfId) : undefined;
    if (origin) origin.unallocated = subtract(origin.unallocated, body.amount);
    return pay(
      body.side === 'CUSTOMER' ? 'CUSTOMER_REFUND' : 'SUPPLIER_REFUND',
      body.partnerId,
      body,
      { amount: body.amount, stampDuty: '0' },
      { unallocated: '0', refundOfId: origin?.id ?? null, notes: body.reason },
    );
  }),
  route(api.payments.allocate, ({ params, body }) => {
    const payment = paymentOf(params.id);
    settle(
      payment,
      found(payment.partner ?? undefined).id,
      payment.kind === 'CUSTOMER_RECEIPT' ? 'CUSTOMER' : 'SUPPLIER',
      body.allocate,
    );
    return payment;
  }),
  route(api.payments.reverse, ({ params, body }) => {
    const payment = paymentOf(params.id);
    if (payment.reversed) throw new MockProblem('resource.invalid_state');
    for (const { entryId, amount } of payment.allocations) {
      SETTLED.set(entryId, subtract(SETTLED.get(entryId) ?? '0', amount));
    }
    Object.assign(payment, { reversed: true, unallocated: '0', allocations: [] });
    move(
      accountOf(payment.accountId),
      'REVERSAL',
      payment.direction === 'IN' ? 'OUT' : 'IN',
      payment.total,
      body.reason,
      { reference: payment.number, paymentId: payment.id },
    );
    for (const item of EXPENSES) {
      if (item.payment.id === payment.id) item.payment = { ...item.payment, reversed: true };
    }
    return payment;
  }),

  route(api.checks.summary, ({ query }) => ({
    from: `${TODAY.slice(0, 7)}-01`,
    to: TODAY,
    items: (
      ['RECU', 'REMIS_EN_BANQUE', 'ENCAISSE', 'IMPAYE', 'RESTITUE', 'ENDOSSE', 'ANNULE'] as const
    ).map((status) => {
      const mine = CHECKS.filter(
        (item) => item.status === status && item.direction === query.direction,
      );
      return { status, count: mine.length, amount: sum(mine.map(({ amount }) => amount)) };
    }),
  })),
  route(api.checks.list, ({ query }) =>
    page(
      CHECKS.filter(
        (item) =>
          item.direction === query.direction &&
          (!query.status || item.status === query.status) &&
          (!query.partnerId || item.partner.id === query.partnerId),
      ).toSorted((a, b) => a.dueDate.localeCompare(b.dueDate)),
    ),
  ),
  route(api.checks.get, ({ params }) => checkOf(params.id)),
  route(api.checks.deposit, ({ body }) => {
    const chosen = body.checks.map(({ id, version }) => checkOf(id, version));
    for (const check of chosen) {
      step(check, 'REMIS_EN_BANQUE', { date: body.date ?? TODAY });
      Object.assign(check, { depositAccountId: body.accountId, depositSlipNo: body.slipNo });
    }
    return {
      count: chosen.length,
      amount: sum(chosen.map(({ amount }) => amount)),
      items: chosen,
    };
  }),
  route(api.checks.clear, ({ params, body }) => {
    const check = step(checkOf(params.id, body.version), 'ENCAISSE', { date: body.date ?? TODAY });
    if (check.depositAccountId) {
      move(
        accountOf(check.depositAccountId),
        'CHECK_DEPOSIT',
        'IN',
        check.amount,
        check.partner.name,
        {
          reference: check.number,
          instrumentId: check.id,
        },
      );
    }
    return check;
  }),
  route(api.checks.bounce, ({ params, body }) =>
    step(checkOf(params.id, body.version), 'IMPAYE', {
      date: body.date ?? TODAY,
      reason: body.reason,
      bankFee: body.bankFee ?? null,
    }),
  ),
  route(api.checks.endorse, ({ params, body }) =>
    Object.assign(step(checkOf(params.id, body.version), 'ENDOSSE'), {
      endorsedTo: partnerOf(body.supplierId),
    }),
  ),
  route(api.checks.giveBack, ({ params, body }) =>
    step(checkOf(params.id, body.version), 'RESTITUE', { reason: body.reason }),
  ),
  route(api.checks.cancel, ({ params, body }) =>
    step(checkOf(params.id, body.version), 'ANNULE', { reason: body.reason }),
  ),

  route(api.expenseCategories.list, ({ query }) => ({
    items: CATEGORIES.filter(({ archived }) => query.archived === true || !archived),
  })),
  route(api.expenseCategories.create, ({ body }) => {
    const made = {
      id: uuid(),
      code: body.code,
      nameFr: body.nameFr,
      nameAr: body.nameAr ?? null,
      parentId: null,
      glAccountCode: body.glAccountCode ?? null,
      archived: false,
    };
    CATEGORIES.push(made);
    return made;
  }),
  route(api.expenseCategories.update, ({ params, body }) => {
    const category = found(CATEGORIES.find(({ id }) => id === params.id));
    for (const [key, value] of Object.entries(body)) {
      if (value !== undefined) Object.assign(category, { [key]: value });
    }
    return category;
  }),
  route(api.expenses.list, ({ query }) =>
    page(
      EXPENSES.filter(
        (item) =>
          (!query.categoryId || item.category.id === query.categoryId) &&
          inPeriod(item.date, query),
      ).toSorted((a, b) => b.date.localeCompare(a.date)),
    ),
  ),
  route(api.expenses.get, ({ params }) => found(EXPENSES.find(({ id }) => id === params.id))),
  route(api.expenses.receipt, ({ params }) =>
    found(files.get(EXPENSES.find(({ id }) => id === params.id)?.receiptFileId ?? '')),
  ),
  route(api.expenses.create, ({ body }) => {
    const { id, code, nameFr, nameAr } = found(
      CATEGORIES.find((item) => item.id === body.categoryId),
    );
    return addExpense(
      { id, code, nameFr, nameAr },
      body.label,
      {
        ht: body.amountHt,
        tva: body.tva?.amount ?? '0',
        code: body.tva?.code ?? null,
        deductible: body.tva?.deductible ?? false,
      },
      body,
      { partnerId: body.partnerId ?? null, receiptFileId: body.receiptFileId ?? null },
    );
  }),

  route(api.paymentSchedules.list, ({ query }) => {
    const items = PLANS.filter((item) => item.status === query.status).toSorted((a, b) =>
      a.dueDate.localeCompare(b.dueDate),
    );
    return {
      ...page(items),
      total: sum(items.map(({ amount }) => amount)),
      overdue: sum(items.filter(({ overdueDays }) => overdueDays > 0).map(({ amount }) => amount)),
    };
  }),
  route(api.paymentSchedules.create, ({ body }) => {
    const items = body.instalments.map((part): Planned => ({
      id: uuid(),
      partner: partnerOf(body.partnerId),
      purchaseDocumentId: body.purchaseDocumentId ?? null,
      documentReference: PURCHASES.find(({ id }) => id === body.purchaseDocumentId)?.number ?? null,
      dueDate: part.dueDate,
      overdueDays: daysLate(part.dueDate),
      amount: part.amount,
      mode: part.mode ?? null,
      accountId: part.accountId ?? null,
      status: 'PLANNED',
      paymentId: null,
      note: part.note ?? null,
      version: 1,
    }));
    PLANS.push(...items);
    return { items };
  }),
  route(api.paymentSchedules.cancel, ({ params }) =>
    Object.assign(found(PLANS.find(({ id }) => id === params.id)), {
      status: 'CANCELLED' as const,
    }),
  ),
  route(api.paymentSchedules.pay, ({ params, body }) => {
    const schedule = found(PLANS.find(({ id }) => id === params.id));
    const { payments } = payAll('SUPPLIER_PAYMENT', {
      partnerId: schedule.partner.id,
      parts: [{ ...body, amount: schedule.amount }],
      allocate: 'OLDEST_FIRST',
    });
    const payment = found(payments[0]);
    Object.assign(schedule, { status: 'PAID', paymentId: payment.id });
    return { schedule, payment };
  }),

  route(api.dailyClosings.preview, ({ query }) => preview(accountOf(query.accountId))),
  route(api.dailyClosings.list, ({ query }) =>
    page(
      CLOSINGS.filter(
        (item) =>
          (!query.accountId || item.accountId === query.accountId) &&
          inPeriod(item.businessDate, query),
      ),
    ),
  ),
  route(api.dailyClosings.get, ({ params }) => found(CLOSINGS.find(({ id }) => id === params.id))),
  route(api.dailyClosings.close, ({ body }) => {
    const account = accountOf(body.accountId);
    if (compare(account.balance, body.expected) !== 0) {
      throw new MockProblem('treasury.expected_changed');
    }
    const closing = seal(account, body.counts, { differenceReason: body.differenceReason ?? null });
    if (!isZero(closing.difference)) {
      const less = isNegative(closing.difference);
      move(
        account,
        'CASH_DIFFERENCE',
        less ? 'OUT' : 'IN',
        less ? negate(closing.difference) : closing.difference,
        'Écart de caisse',
      );
    }
    for (const item of MOVEMENTS) {
      if (item.accountId === account.id && item.date === closing.businessDate) {
        item.closingId = closing.id;
      }
    }
    account.lastClosedOn = closing.businessDate;
    account.overdueClosing = null;
    return closing;
  }),
];
