import { api } from '@zaki/contracts';
import { route } from '@zaki/ui/testing';
import { add, sum } from '../src/decimal.js';
import type { MockArea } from './kit.js';
import { ACCOUNTS, sampleStamp } from './world.js';

export const treasury: MockArea = () => [
  route(api.treasuryAccounts.list, () => ({ items: ACCOUNTS })),
  route(api.payments.quoteReceipt, ({ body }) => {
    const parts = body.parts.map((part) => {
      const amount = part.amount ?? part.tendered ?? '0';
      const stampDuty = part.mode === 'CASH' ? sampleStamp(amount) : '0';
      return { mode: part.mode, amount, stampDuty, total: add(amount, stampDuty), change: '0' };
    });
    return {
      parts,
      amount: sum(parts.map(({ amount }) => amount)),
      stampDuty: sum(parts.map(({ stampDuty }) => stampDuty)),
      total: sum(parts.map(({ total }) => total)),
      allocations: [],
      unallocated: '0',
      warnings: [],
    };
  }),
];
