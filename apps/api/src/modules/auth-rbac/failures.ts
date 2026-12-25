import { AppError } from '../../platform/kernel/index.js';
import { Prisma } from '../../platform/database/index.js';

/** `code` completes the translation key, for example `password.too_short`. */
export const invalidField = (path: string, code: string): AppError =>
  new AppError('request.invalid', { fields: [{ path, code }] });

const prismaCode = (error: unknown): string | null =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;

/** Turns a constraint the database enforced into the answer the caller can act on. */
export async function onConstraint<T>(
  work: Promise<T>,
  failures: { readonly duplicate?: () => AppError; readonly reference?: () => AppError },
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const code = prismaCode(error);
    if (code === 'P2002' && failures.duplicate) throw failures.duplicate();
    if (code === 'P2003' && failures.reference) throw failures.reference();
    throw error;
  }
}
