import { Prisma } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';

export const invalidField = (path: string, code: string): AppError =>
  new AppError('request.invalid', { fields: [{ path, code }] });
export const notFound = (): AppError => new AppError('resource.not_found');

/** Turns a constraint the database enforced into the answer the caller can act on. */
export async function onConstraint<T>(
  work: Promise<T>,
  failures: { readonly duplicate?: () => AppError; readonly reference?: () => AppError },
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;
    if (code === 'P2002' && failures.duplicate) throw failures.duplicate();
    if (code === 'P2003' && failures.reference) throw failures.reference();
    throw error;
  }
}

export const alreadyExists = (field: string) => () =>
  new AppError('resource.already_exists', { params: { field } });

/** A DATE column: midnight UTC in the driver, a calendar date everywhere else. */
export const dateText = (value: Date): string => value.toISOString().slice(0, 10);
export const dateOrNull = (value: Date | null): string | null => (value ? dateText(value) : null);
export const dateColumn = (text: string): Date => new Date(`${text}T00:00:00.000Z`);

/** `updateMany` data without the keys the caller left out. */
export function given<T extends object>(values: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as never;
}

/** One page plus one row, to know whether another page follows. */
export function pageOf<R, T>(
  rows: readonly R[],
  limit: number,
  present: (row: R) => T,
  cursor: (row: R) => string,
): { items: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(present),
    nextCursor: rows.length > limit && last !== undefined ? cursor(last) : null,
  };
}

/**
 * The same comparison written as a pattern, for a search over a whole catalogue: folding each
 * name with `translate` takes PostgreSQL about ten times longer than matching one.
 */
export const foldPattern = (text: string): string =>
  [...fold(text)]
    .map((letter) => {
      const others = [...FOLD_FROM].filter((_, at) => FOLD_TO[at] === letter);
      if (others.length > 0) return `[${letter}${others.join('')}]`;
      return /[\p{L}\p{N}\s]/u.test(letter) ? letter : `\\${letter}`;
    })
    .join('');

/**
 * Text as people type it: no accents, no capitals, and one spelling for the Arabic letters that
 * are written loosely (أ إ آ ا, ى ي, ة ه).
 */
export const FOLD_FROM = 'àâäáãéèêëíîïìóôöòõúùûüçñأإآىة';
export const FOLD_TO = 'aaaaaeeeeiiiiooooouuuucnااايه';
export function fold(text: string): string {
  return [...text.toLowerCase()]
    .map((letter) => {
      const at = [...FOLD_FROM].indexOf(letter);
      return at < 0 ? letter : ([...FOLD_TO][at] ?? letter);
    })
    .join('');
}
export const likePattern = (text: string): string => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
