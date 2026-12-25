import { D, toAmount, type Decimal } from '@zaki/fiscal-engine';
import { Prisma } from '../../../platform/database/index.js';

/** Prisma brings its own Decimal class. The engine only trusts its own. */
export const dec = (value: Prisma.Decimal): Decimal => D(value.toFixed());
export const toDb = (value: Decimal): Prisma.Decimal => new Prisma.Decimal(toAmount(value));
export const toDbDate = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
export const isoDate = (date: Date): string => date.toISOString().slice(0, 10);
