import { z } from 'zod';

export type FieldType =
  'TEXT' | 'LONG_TEXT' | 'INTEGER' | 'DECIMAL' | 'BOOLEAN' | 'DATE' | 'SELECT' | 'MULTI_SELECT';

/** A choice is its own label, or has one for each language. */
const choices = z.array(
  z.union([
    z.string().transform((value) => ({ value, labelFr: value, labelAr: value })),
    z.object({ value: z.string(), labelFr: z.string(), labelAr: z.string() }),
  ]),
);
const YES_NO = { fr: ['Oui', 'Non'], ar: ['نعم', 'لا'] } as const;

/** A stored value as people read it. Null when there is nothing to print. */
export function printedValue(
  field: { readonly type: FieldType; readonly options: unknown },
  value: unknown,
  locale: 'fr' | 'ar',
): string | null {
  if (typeof value === 'boolean') return YES_NO[locale][value ? 0 : 1];
  if (Array.isArray(value)) {
    const items = value.map((item) => printedValue(field, item, locale)).filter(Boolean);
    return items.length ? items.join(locale === 'ar' ? '، ' : ', ') : null;
  }
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (text === '') return null;
  switch (field.type) {
    case 'DATE':
      return text.replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$3/$2/$1');
    case 'DECIMAL':
      return text.replace('.', ',');
    case 'SELECT':
    case 'MULTI_SELECT': {
      const known = choices.safeParse(field.options).data?.find((item) => item.value === text);
      return known ? known[locale === 'ar' ? 'labelAr' : 'labelFr'] : text;
    }
    default:
      return text;
  }
}
