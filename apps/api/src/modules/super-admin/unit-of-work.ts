import type { PlatformTx } from '../../platform/database/index.js';
import { Prisma } from '../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../platform/kernel/index.js';
import type { Deps } from './ports.js';

/** The part of a request that use cases need. A scheduled job has no administrator. */
export type Actor = Pick<PlatformContext, 'now' | 'fiscalDate'>;

/** Runs `effect` once the transaction has committed, and never when it rolled back. */
export type AfterCommit = (effect: () => Promise<void>) => void;

/** One user action: one transaction, then its announcements. */
export async function unitOfWork<T>(
  deps: Pick<Deps, 'db'>,
  work: (tx: PlatformTx, afterCommit: AfterCommit) => Promise<T>,
): Promise<T> {
  const effects: (() => Promise<void>)[] = [];
  let result: T;
  try {
    result = await deps.db.withPlatform((tx) => work(tx, (effect) => void effects.push(effect)));
  } catch (error) {
    // Two administrators created the same thing at once: the checks before it saw neither.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new AppError('resource.already_exists');
    throw error;
  }
  // The change is saved. A message lost here is made good by the readers' own reload, so it
  // must not turn a success into an error.
  await Promise.allSettled(effects.map((effect) => effect()));
  return result;
}

class Rollback<T> extends Error {
  constructor(readonly value: T) {
    super('rollback');
  }
}

/**
 * Runs a change for real, reads the outcome, and undoes it. A preview made this way cannot
 * disagree with the change it announces.
 */
export async function rehearse<T>(
  deps: Pick<Deps, 'db'>,
  work: (tx: PlatformTx) => Promise<T>,
): Promise<T> {
  try {
    await deps.db.withPlatform(async (tx) => {
      throw new Rollback(await work(tx));
    });
  } catch (error) {
    if (error instanceof Rollback) return error.value as T;
    throw error;
  }
  throw new Error('A rehearsal always rolls back');
}

export const invalidField = (path: string, code: string) =>
  new AppError('request.invalid', { fields: [{ path, code }] });
