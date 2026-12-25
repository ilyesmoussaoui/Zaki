import { Prisma } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';

export const invalidField = (path: string, code: string): AppError =>
  new AppError('request.invalid', { fields: [{ path, code }] });
export const notFound = (): AppError => new AppError('resource.not_found');

/** Turns a rule that the database enforced into an answer the caller can act on. */
export async function onConstraint<T>(
  work: Promise<T>,
  failures: { readonly P2002?: AppError; readonly P2003?: AppError; readonly overlap?: AppError },
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      const known = error.code === 'P2002' || error.code === 'P2003' ? failures[error.code] : null;
      if (known) throw known;
    }
    if (failures.overlap && String(error).includes('ex_commission_assignments_overlap')) {
      throw failures.overlap;
    }
    throw error;
  }
}
