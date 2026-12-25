import type { FastifyError } from 'fastify';
import { z } from 'zod';
import { Prisma, sqlErrorOf } from '../database/index.js';
import { AppError } from '../kernel/index.js';

export function invalidInput(part: string, error: z.ZodError): AppError {
  const fields = error.issues.slice(0, 50).flatMap((issue) => {
    const base = part === 'body' ? [] : [part];
    // An unknown key is reported by name, like any field that does not exist.
    const keys = issue.code === 'unrecognized_keys' ? issue.keys : [undefined];
    return keys.map((key) => ({
      path: [...base, ...issue.path, ...(key === undefined ? [] : [key])].map(String).join('.'),
      code: issue.code,
    }));
  });
  return new AppError('request.invalid', { fields });
}

/** Turns anything thrown into an expected error, or null for a bug. */
export function toAppError(error: unknown): AppError | null {
  if (error instanceof AppError) return error;
  // Written by the trigger of 20261227040200_replication: the row is a copy of another server's.
  if (sqlErrorOf(error)?.code === 'ZK040') return new AppError('tenant.managed_by_server');
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return new AppError('resource.already_exists');
    if (error.code === 'P2003') return new AppError('resource.in_use');
    if (error.code === 'P2025') return new AppError('resource.not_found');
    // Pool exhausted, or a write conflict: the client may retry with the same key.
    if (error.code === 'P2024' || error.code === 'P2028' || error.code === 'P2034') {
      return new AppError('server.unavailable');
    }
    return null;
  }
  const status = (error as Partial<FastifyError> | null)?.statusCode;
  // Raised by Fastify itself: malformed JSON, body too large, wrong content type.
  if (status && status >= 400 && status < 500) return new AppError('request.invalid');
  return null;
}
