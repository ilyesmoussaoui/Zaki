import { api, type ResponseOf } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import {
  add,
  compare,
  isNegative,
  isPositive,
  multiply,
  quotient,
  round,
  subtract,
  sum,
} from '../src/decimal.js';
import { monthBefore } from '../src/shared/period.js';
import { found, page, uuid, type MockArea } from './kit.js';
import { DOCUMENTS } from './sales.js';
import { CLIENTS, FAMILIES, TODAY } from './world.js';

type Plan = api.CommissionPlan;
type Detail = api.CommissionDetail;
type Tier = Plan['ladders'][number]['tiers'][number];

const rep = (code: string, fullName: string, isDriver = false): api.SalesRep => ({
  id: uuid(),
  code,
  fullName,
  isDriver,
  user: null,
  phone: null,
  idCardNumber: null,
  archived: false,
  version: 1,
});
const SAMIR = rep('V01', 'Samir Haddad');
const LOTFI = rep('V02', 'Lotfi Meziane');
const RYM = rep('V03', 'Rym Cherif');
const HOCINE = rep('C01', 'Hocine Daoud', true);
const REPS = [SAMIR, LOTFI, RYM, HOCINE];
const refOf = ({ id, code, fullName }: api.SalesRep) => ({ id, code, fullName });

const start = `${monthBefore(TODAY, 6)}-01`;
const on = (who: api.SalesRep, monthlyTarget: string | null) => ({
  id: uuid(),
  rep: refOf(who),
  validFrom: start,
  validTo: null,
  monthlyTarget,
});
const tier = (from: string, rate: string): Tier => ({ from, rate });
const PLANS: Plan[] = [
  {
    id: uuid(),
    code: 'COM-A',
    name: 'Commerciaux',
    basis: 'COLLECTED_HT',
    tierMode: 'PROGRESSIVE',
    ladders: [
      {
        family: null,
        tiers: [
          tier('0', '0.5'),
          tier('1000000', '0.8'),
          tier('2500000', '1.2'),
          tier('5000000', '1.5'),
        ],
      },
    ],
    assignments: [on(SAMIR, '3000000'), on(LOTFI, '3000000'), on(RYM, '2000000')],
    archived: false,
    version: 1,
  },
  {
    id: uuid(),
    code: 'CHAUF',
    name: 'Chauffeurs livreurs',
    basis: 'COLLECTED_AMOUNT',
    tierMode: 'WHOLE',
    ladders: [{ family: null, tiers: [tier('0', '0.4'), tier('800000', '0.6')] }],
    assignments: [on(HOCINE, null)],
    archived: false,
    version: 1,
  },
];

/** Good enough for a sample: the real rules are in the API. */
function climb(tiers: readonly Tier[], mode: Plan['tierMode'], base: string) {
  const reached = tiers.filter((t, i) => i === 0 || compare(base, t.from) >= 0);
  const kept = mode === 'WHOLE' ? reached.slice(-1) : reached;
  return kept.map(({ from, rate }, i) => {
    const next = mode === 'WHOLE' ? undefined : reached[i + 1];
    const part = mode === 'WHOLE' ? base : subtract(next?.from ?? base, from);
    return { from, rate, base: part, amount: round(quotient(multiply(part, rate), '100'), 2) };
  });
}

const last = monthBefore(TODAY, 1);
const current = TODAY.slice(0, 7);
const invoices = DOCUMENTS.filter((d) => d.type === 'FACTURE' && d.number !== null);
const clientName = (id: string) => CLIENTS.find((c) => c.id === id)?.legalName ?? '';

/** Net money of one month, for each rep. */
const MONEY: readonly [api.SalesRep, string, readonly string[], string][] = [
  [SAMIR, last, ['1840000', '962400', '1210350', '418200'], '0'],
  [LOTFI, last, ['1122000', '640500'], '350000'],
  [RYM, last, ['884300', '512000', '1130000', '96400'], '0'],
  [HOCINE, last, ['212400', '186000', '254100', '198750'], '0'],
  [SAMIR, current, ['1420000', '738200'], '560000'],
  [LOTFI, current, ['905000', '1310000'], '0'],
  [RYM, current, ['618000'], '240000'],
  [HOCINE, current, ['174300', '221900'], '0'],
];

function sample(who: api.SalesRep, month: string, amounts: readonly string[], waiting: string) {
  const plan = found(PLANS.find((p) => p.assignments.some((a) => a.rep.id === who.id)));
  const documentAt = (index: number) => {
    const doc = found(invoices[(index + REPS.indexOf(who)) % invoices.length]);
    return {
      document: { id: doc.id, number: doc.number ?? '', type: 'FACTURE' as const },
      client: clientName(doc.clientId),
    };
  };
  const baseOf = (amount: string) =>
    plan.basis === 'COLLECTED_HT' ? round(quotient(amount, '1.19'), 2) : amount;
  const lines: Detail['lines'] = amounts.map((collected, index) => ({
    kind: 'COLLECTED',
    date: `${month}-${String(4 + index * 5).padStart(2, '0')}`,
    month,
    ...documentAt(index),
    collected,
    base: baseOf(collected),
  }));
  const collected = sum(amounts);
  const base = sum(lines.map((line) => line.base ?? '0'));
  const [ladder] = plan.ladders;
  const tiers = ladder?.tiers ?? [];
  const slices = climb(tiers, plan.tierMode, base);
  const commission = sum(slices.map((s) => s.amount));
  const bounced = who === LOTFI && month === last;
  const adjustments = bounced
    ? [
        {
          month: monthBefore(TODAY, 2),
          before: '17240.0000',
          after: '12810.0000',
          amount: '-4430.0000',
        },
      ]
    : [];
  if (bounced) {
    lines.push({
      kind: 'REVERSED',
      date: `${month}-19`,
      month: monthBefore(TODAY, 2),
      ...documentAt(3),
      collected: '-659000',
      base: baseOf('-659000'),
    });
  }
  const adjustment = sum(adjustments.map((a) => a.amount));
  const total = add(commission, adjustment);
  const detail: Detail = {
    rep: refOf(who),
    plan: { id: plan.id, code: plan.code, name: plan.name },
    state: 'OPEN',
    statementId: null,
    collected,
    base,
    commission,
    adjustment,
    correction: '0',
    carriedIn: '0',
    total,
    payable: isNegative(total) ? '0' : total,
    target: plan.assignments.find((a) => a.rep.id === who.id)?.monthlyTarget ?? null,
    waiting,
    blockedBy: null,
    month,
    basis: plan.basis,
    tierMode: plan.tierMode,
    ladders: [{ family: null, tiers, base, amount: commission, slices }],
    adjustments,
    correctionReason: null,
    lines,
    pending: isPositive(waiting)
      ? [{ reason: 'CHECK_NOT_CASHED', ...documentAt(5), amount: waiting }]
      : [],
    validatedAt: null,
    validatedBy: null,
    paidBy: null,
    viaPayroll: false,
  };
  return detail;
}
const DETAILS = MONEY.map((m) => sample(...m));
const of = (month: string) => DETAILS.filter((d) => d.month === month);
const rowOf = (d: Detail) => api.commissionRow.parse(d);

const CATEGORIES: ResponseOf<typeof api.expenseCategories.list>['items'] = [
  ['641', 'Commissions sur ventes', 'عمولات البيع'],
  ['625', 'Déplacements et missions', 'تنقلات ومهمات'],
].map(([code = '', nameFr = '', nameAr = '']) => ({
  id: uuid(),
  code,
  nameFr,
  nameAr,
  parentId: null,
  glAccountCode: null,
  archived: false,
}));

const familyRef = (id: string | null) => {
  if (id === null) return null;
  const { nameFr, nameAr } = found(FAMILIES.find((f) => f.id === id));
  return { id, nameFr, nameAr };
};

export const commissions: MockArea = (state) => [
  route(api.salesReps.list, () => page(REPS)),
  route(api.expenseCategories.list, () => ({ items: CATEGORIES })),
  route(api.commissionPlans.list, ({ query }) => ({
    items: PLANS.filter((p) => query.archived === 'true' || !p.archived),
  })),
  route(api.commissionPlans.create, ({ body: { ladders, ...body } }) => {
    if (PLANS.some((p) => p.code === body.code)) throw new MockProblem('resource.already_exists');
    const plan: Plan = {
      ...body,
      id: uuid(),
      ladders: ladders.map(({ familyId, tiers }) => ({ family: familyRef(familyId), tiers })),
      assignments: [],
      archived: false,
      version: 1,
    };
    PLANS.push(plan);
    return plan;
  }),
  route(api.commissionPlans.update, ({ params, body: { ladders, version, ...body } }) => {
    const plan = found(PLANS.find((p) => p.id === params.id));
    if (plan.version !== version) throw new MockProblem('resource.version_conflict');
    if (ladders) {
      plan.ladders = ladders.map(({ familyId, tiers }) => ({ family: familyRef(familyId), tiers }));
    }
    return Object.assign(plan, body, { version: version + 1 });
  }),
  route(api.commissionPlans.assign, ({ params, body }) => {
    const plan = found(PLANS.find((p) => p.id === params.id));
    if (plan.assignments.some((a) => a.rep.id === body.salesRepId && a.validTo === null)) {
      throw new MockProblem('request.invalid', {
        fields: [{ path: 'validFrom', code: 'already_on_plan' }],
      });
    }
    plan.assignments.push({
      id: uuid(),
      rep: refOf(found(REPS.find((r) => r.id === body.salesRepId))),
      validFrom: body.validFrom,
      validTo: body.validTo ?? null,
      monthlyTarget: body.monthlyTarget ?? null,
    });
    return plan;
  }),
  route(api.commissionPlans.updateAssignment, ({ params, body }) => {
    const plan = found(PLANS.find((p) => p.id === params.id));
    Object.assign(found(plan.assignments.find((a) => a.id === params.assignmentId)), body);
    return plan;
  }),
  route(api.commissions.mine, ({ params }) => ({
    items: of(params.month).filter((d) => d.rep.id === SAMIR.id),
  })),
  route(api.commissions.detail, ({ params }) =>
    found(of(params.month).find((d) => d.rep.id === params.salesRepId)),
  ),
  route(api.commissions.month, ({ params }) => {
    const items = of(params.month).map(rowOf);
    const total = (key: 'collected' | 'total' | 'payable' | 'waiting') =>
      sum(items.map((i) => i[key]));
    return {
      canValidate: params.month < current,
      items,
      totals: {
        collected: total('collected'),
        total: total('total'),
        payable: total('payable'),
        waiting: total('waiting'),
      },
    };
  }),
  route(api.commissions.validate, ({ params, body }) => ({
    items: body.items.map((item) => {
      const detail = found(of(params.month).find((d) => d.rep.id === item.salesRepId));
      const total = add(detail.total, item.correction?.amount ?? '0');
      Object.assign(detail, {
        state: isPositive(total) ? 'TO_PAY' : 'NOTHING_DUE',
        statementId: uuid(),
        correction: item.correction?.amount ?? '0',
        correctionReason: item.correction?.reason ?? null,
        total,
        payable: isPositive(total) ? total : '0',
        validatedAt: new Date().toISOString(),
        validatedBy: state.me?.user.fullName ?? null,
      });
      return rowOf(detail);
    }),
  })),
  route(api.commissions.pay, ({ params }) => {
    const detail = found(DETAILS.find((d) => d.statementId === params.id));
    return rowOf(Object.assign(detail, { state: 'PAID', paidBy: 'TREASURY' }));
  }),
];
