import { describe, expect, it } from 'vitest';
import {
  canMovePayment,
  nextPeriod,
  periodAt,
  renewalState,
  type PaymentStatus,
} from './billing.js';
import { addMonths, isIsoDate } from './calendar.js';
import { identityWarnings, normaliseIdentifier } from './identity.js';
import {
  canApply,
  statusAfterReactivation,
  type TenantAction,
  type TenantStatus,
} from './tenant-lifecycle.js';

describe('calendar', () => {
  it('recognises real dates only', () => {
    expect(['2028-02-29', '2027-02-29', '2027-2-1', '2027-13-01'].map(isIsoDate)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
  it('uses the last day of a shorter month', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
  });
});

describe('billing periods', () => {
  it('does not drift after a short month', () => {
    expect([0, 1, 2].map((i) => periodAt('2027-01-31', 'MONTHLY', i))).toEqual([
      { start: '2027-01-31', end: '2027-02-27' },
      { start: '2027-02-28', end: '2027-03-30' },
      { start: '2027-03-31', end: '2027-04-29' },
    ]);
  });
  it.each(['MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL'] as const)(
    '%s periods follow each other without a gap',
    (cycle) => {
      let period = periodAt('2027-08-31', cycle, 0);
      for (let i = 1; i < 30; i += 1) {
        const next = nextPeriod('2027-08-31', cycle, period.end);
        expect(next).toEqual(periodAt('2027-08-31', cycle, i));
        period = next;
      }
    },
  );
  it('returns to the regular dates after a period agreed by hand', () => {
    expect(nextPeriod('2027-01-01', 'QUARTERLY', '2027-04-30')).toEqual({
      start: '2027-05-01',
      end: '2027-06-30',
    });
  });
  it('reports the renewal state at each bound', () => {
    const state = (today: string) => renewalState('2027-03-31', 14, today).state;
    expect(
      ['2027-02-28', '2027-03-01', '2027-03-31', '2027-04-01', '2027-04-14', '2027-04-15'].map(
        state,
      ),
    ).toEqual(['CURRENT', 'DUE_SOON', 'DUE_SOON', 'IN_GRACE', 'IN_GRACE', 'GRACE_EXPIRED']);
  });
  it('moves payments forward only', () => {
    const all: PaymentStatus[] = ['PENDING', 'CONFIRMED', 'REJECTED', 'REFUNDED'];
    const allowed = all.flatMap((a) =>
      all.filter((b) => canMovePayment(a, b)).map((b) => `${a}>${b}`),
    );
    expect(allowed).toEqual(['PENDING>CONFIRMED', 'PENDING>REJECTED', 'CONFIRMED>REFUNDED']);
  });
});

describe('tenant lifecycle', () => {
  const statuses: TenantStatus[] = [
    'PROSPECT',
    'TRIAL',
    'ACTIVE',
    'PAST_DUE',
    'SUSPENDED',
    'ARCHIVED',
  ];
  it.each<[TenantAction, TenantStatus[]]>([
    ['START_TRIAL', ['PROSPECT']],
    ['ACTIVATE', ['PROSPECT', 'TRIAL', 'PAST_DUE']],
    ['MARK_PAST_DUE', ['TRIAL', 'ACTIVE']],
    ['SUSPEND', ['TRIAL', 'ACTIVE', 'PAST_DUE']],
    ['REACTIVATE', ['SUSPENDED', 'ARCHIVED']],
    ['ARCHIVE', ['PROSPECT', 'SUSPENDED']],
  ])('%s is allowed from %j only', (action, from) => {
    expect(statuses.filter((s) => canApply(action, s))).toEqual(from);
  });

  it('does not hide an unpaid subscription when reactivating', () => {
    const today = '2027-05-10';
    const sub = (currentPeriodEnd: string) => ({ status: 'PAST_DUE' as const, currentPeriodEnd });
    expect(
      statusAfterReactivation({ subscription: sub('2027-05-10'), trialEndsOn: null, today }),
    ).toBe('ACTIVE');
    expect(
      statusAfterReactivation({ subscription: sub('2027-05-09'), trialEndsOn: null, today }),
    ).toBe('PAST_DUE');
    expect(statusAfterReactivation({ subscription: null, trialEndsOn: '2027-05-10', today })).toBe(
      'TRIAL',
    );
    expect(statusAfterReactivation({ subscription: null, trialEndsOn: '2027-05-09', today })).toBe(
      'PAST_DUE',
    );
  });
});

describe('company identifiers', () => {
  it('keeps leading zeros and removes typed spacing', () => {
    expect(normaliseIdentifier(' 0012 1609 8765 432 ')).toBe('001216098765432');
    expect(normaliseIdentifier('16/00-0012345b21')).toBe('16/00-0012345B21');
  });
  it('warns about an unusual format without refusing it', () => {
    const usual = {
      nif: '001216098765432',
      nis: '001216098765432',
      rc: '16/00-0012345B21',
      ai: '16012345678',
    };
    expect(identityWarnings(usual)).toEqual([]);
    expect(identityWarnings({ ...usual, nif: '12' })).toEqual([
      { code: 'unusual_format', field: 'nif' },
    ]);
  });
});
