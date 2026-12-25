import { z } from 'zod';

export const uuid = z.uuid();
/** An amount, quantity or price: at most 14 integer digits and 4 decimals, as a string. */
export const decimalString = z.string().regex(/^-?\d{1,14}(\.\d{1,4})?$/, 'decimal');
export const positiveDecimalString = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'decimal');
/** A percentage: 19.0000 means 19 %. */
export const rateString = z.string().regex(/^\d{1,5}(\.\d{1,4})?$/, 'rate');
/** A calendar date in Africa/Algiers. */
export const fiscalDate = z.iso.date();
export const instant = z.iso.datetime();
export const locale = z.enum(['fr', 'ar', 'en']);
export type Locale = z.infer<typeof locale>;
/** Version of a row, for optimistic locking. */
export const version = z.int().positive();
export const reason = z.string().trim().min(5).max(500);

export const idParams = z.strictObject({ id: uuid });
export const noContent = z.null();

/** Every list uses a keyset cursor. */
export const pageQuery = z.strictObject({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(120).optional(),
});
export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });
