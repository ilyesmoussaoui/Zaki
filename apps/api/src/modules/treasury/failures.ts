import { FiscalError } from '@zaki/fiscal-engine';
import { Prisma } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';

export const invalidField = (path: string, code: string): AppError =>
  new AppError('request.invalid', { fields: [{ path, code }] });

export const notFound = (): AppError => new AppError('resource.not_found');
export const invalidState = (status?: string): AppError =>
  new AppError('resource.invalid_state', status ? { params: { status } } : {});

/** Turns the constraint that the database enforced into an answer the caller can act on. */
export async function onConstraint<T>(
  work: Promise<T>,
  failures: { readonly duplicate?: AppError; readonly reference?: AppError },
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;
    if (code === 'P2002' && failures.duplicate) throw failures.duplicate;
    if (code === 'P2003' && failures.reference) throw failures.reference;
    throw error;
  }
}

/** The fiscal engine refuses input that is legal JSON but not legal money or an unknown code. */
export function fiscalInput<T>(path: string, compute: () => T): T {
  try {
    return compute();
  } catch (error) {
    if (error instanceof FiscalError) throw invalidField(path, error.code.toLowerCase());
    throw error;
  }
}
