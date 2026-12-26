import { createHmac } from 'node:crypto';
import type { Database, TenantScope, TenantTx } from '../database/index.js';
import { AppError } from '../kernel/index.js';

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const KEY_FORMAT = /^[\x21-\x7e]{8,120}$/;

/** Keyed, because a request can hold a guessable secret such as a temporary password. */
export function requestHash(key: Buffer, parts: readonly unknown[]): string {
  return createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');
}

/**
 * Runs `work` and stores its answer in one transaction. When two requests race, the
 * second insert waits for the first transaction, then finds its answer.
 */
export async function runOnce(
  db: Database,
  ctx: TenantScope & { readonly now: Date },
  request: {
    /** Null for a client of the order portal, who is not a user. The hash still names them. */
    userId: string | null;
    key: string;
    hash: string;
    status: number;
  },
  work: (tx: TenantTx) => Promise<unknown>,
): Promise<{ body: unknown; replayed: boolean }> {
  return db.withTenant(ctx, async (tx) => {
    await tx.idempotencyKey.deleteMany({ where: { expiresAt: { lte: ctx.now } } });
    const { count } = await tx.idempotencyKey.createMany({
      data: {
        tenantId: ctx.tenantId,
        userId: request.userId,
        key: request.key,
        requestHash: request.hash,
        expiresAt: new Date(ctx.now.getTime() + KEEP_MS),
      },
      skipDuplicates: true,
    });
    if (count === 0) {
      const stored = await tx.idempotencyKey.findFirstOrThrow({ where: { key: request.key } });
      if (stored.requestHash !== request.hash) throw new AppError('request.idempotency_key_reused');
      return { body: stored.responseBody, replayed: true };
    }
    const body = await work(tx);
    await tx.idempotencyKey.updateMany({
      where: { key: request.key },
      data: { responseStatus: request.status, responseBody: body as object },
    });
    return { body, replayed: false };
  });
}
