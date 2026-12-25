import { z } from 'zod';
import type { FieldDefinition } from './fields.js';

const YES_NO = { fr: ['Oui', 'Non'], ar: ['نعم', 'لا'] } as const;

/** A stored value as people read it. Null when there is nothing to print. */
export function printedValue(
  field: Pick<FieldDefinition, 'type' | 'options'>,
  value: unknown,
  locale: 'fr' | 'ar',
): string | null {
  if (typeof value === 'boolean') return YES_NO[locale][value ? 0 : 1];
  if (Array.isArray(value)) {
    const items = value.map((item) => printedValue(field, item, locale)).filter(Boolean);
    return items.length ? items.join(locale === 'ar' ? '، ' : ', ') : null;
  }
  if (typeof value !== 'string' || value === '') return null;
  switch (field.type) {
    case 'DATE':
      return value.replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$3/$2/$1');
    case 'DECIMAL':
      return value.replace('.', ',');
    case 'SELECT':
    case 'MULTI_SELECT': {
      const known = field.options.find((option) => option.value === value);
      return known ? known[locale === 'ar' ? 'labelAr' : 'labelFr'] : value;
    }
    default:
      return value;
  }
}

/** One field as it was when the document was validated, readable in both languages. */
export const frozenField = z.object({
  key: z.string(),
  labelFr: z.string(),
  labelAr: z.string(),
  fr: z.string(),
  ar: z.string(),
});
export type FrozenField = z.infer<typeof frozenField>;

export const freezeValues = (
  definitions: readonly FieldDefinition[],
  values: Readonly<Record<string, unknown>>,
): FrozenField[] =>
  definitions.flatMap((field) => {
    const fr = printedValue(field, values[field.key], 'fr');
    const ar = printedValue(field, values[field.key], 'ar');
    const { key, labelFr, labelAr } = field;
    return fr === null || ar === null ? [] : [{ key, labelFr, labelAr, fr, ar }];
  });
