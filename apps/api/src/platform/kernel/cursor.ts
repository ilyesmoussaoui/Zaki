import type { z } from 'zod';
import { AppError } from './errors.js';

/** The sort key of the last row on a page. Tenant scoping applies again on the next page. */
export const encodeCursor = (key: unknown): string =>
  Buffer.from(JSON.stringify(key)).toString('base64url');

export function decodeCursor<T extends z.ZodType>(schema: T, cursor: string): z.output<T> {
  try {
    return schema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw new AppError('request.invalid', { fields: [{ path: 'cursor', code: 'invalid' }] });
  }
}
