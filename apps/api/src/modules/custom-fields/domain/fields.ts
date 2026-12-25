import type {
  CustomFieldOption,
  CustomFieldType,
  CustomFieldValue,
  CustomFieldValues,
} from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import { z } from 'zod';

export interface FieldDefinition {
  readonly key: string;
  readonly type: CustomFieldType;
  readonly labelFr: string;
  readonly labelAr: string;
  readonly options: readonly CustomFieldOption[];
  readonly rules: {
    readonly min: string | null;
    readonly max: string | null;
    readonly maxLength: number | null;
  };
  readonly isRequired: boolean;
  readonly defaultValue: CustomFieldValue;
}

export type FieldProblem =
  | 'required'
  | 'invalid'
  | 'too_long'
  | 'too_small'
  | 'too_large'
  | 'unknown_choice'
  | 'unknown_field';

const DEFAULT_LENGTH = { TEXT: 240, LONG_TEXT: 2000 } as const;
const INTEGER = /^-?\d{1,14}$/;
const DECIMAL = /^-?\d{1,14}(\.\d{1,4})?$/;
const date = z.iso.date();

type Checked = { readonly value: CustomFieldValue } | { readonly problem: FieldProblem };

/** One value as it will be stored, or what is wrong with it. */
export function checkValue(
  field: FieldDefinition,
  input: CustomFieldValue,
  previous: CustomFieldValue = null,
): Checked {
  if (input === null || input === '') return { value: null };
  // A choice that was removed since stays valid where it is already used.
  const isChoice = (value: string) =>
    field.options.some((option) => option.value === value) ||
    (Array.isArray(previous) ? previous.includes(value) : previous === value);

  if (field.type === 'BOOLEAN') {
    return typeof input === 'boolean' ? { value: input } : { problem: 'invalid' };
  }
  if (field.type === 'MULTI_SELECT') {
    if (!Array.isArray(input)) return { problem: 'invalid' };
    if (!input.every(isChoice)) return { problem: 'unknown_choice' };
    return { value: input.length ? [...new Set(input)] : null };
  }
  if (typeof input !== 'string') return { problem: 'invalid' };
  switch (field.type) {
    case 'SELECT':
      return isChoice(input) ? { value: input } : { problem: 'unknown_choice' };
    case 'DATE':
      return date.safeParse(input).success ? { value: input } : { problem: 'invalid' };
    case 'INTEGER':
    case 'DECIMAL': {
      if (!(field.type === 'INTEGER' ? INTEGER : DECIMAL).test(input)) {
        return { problem: 'invalid' };
      }
      const { min, max } = field.rules;
      if (min !== null && D(input).lessThan(min)) return { problem: 'too_small' };
      if (max !== null && D(input).greaterThan(max)) return { problem: 'too_large' };
      return { value: D(input).toFixed() };
    }
    case 'TEXT':
    case 'LONG_TEXT': {
      const text = input.trim();
      const limit = field.rules.maxLength ?? DEFAULT_LENGTH[field.type];
      if (text.length > limit) return { problem: 'too_long' };
      return { value: text === '' ? null : text };
    }
  }
}

/**
 * What a record will hold after an edit. Values of retired fields are kept untouched, and never
 * accepted from outside. A new record (`previous` null) starts with the proposed values.
 */
export function mergeValues(
  definitions: readonly FieldDefinition[],
  previous: CustomFieldValues | null,
  input: CustomFieldValues,
  options: { readonly allowMissing: boolean },
): { values: CustomFieldValues; problems: { key: string; problem: FieldProblem }[] } {
  const values: CustomFieldValues = previous
    ? { ...previous }
    : Object.fromEntries(definitions.map((field) => [field.key, field.defaultValue]));
  const problems: { key: string; problem: FieldProblem }[] = [];
  const known = new Map(definitions.map((field) => [field.key, field]));
  for (const [key, value] of Object.entries(input)) {
    const field = known.get(key);
    if (!field) {
      problems.push({ key, problem: 'unknown_field' });
      continue;
    }
    const checked = checkValue(field, value, previous?.[key]);
    if ('problem' in checked) problems.push({ key, problem: checked.problem });
    else values[key] = checked.value;
  }
  if (!options.allowMissing) {
    const failed = new Set(problems.map((item) => item.key));
    for (const field of definitions) {
      if (field.isRequired && (values[field.key] ?? null) === null && !failed.has(field.key)) {
        problems.push({ key: field.key, problem: 'required' });
      }
    }
  }
  // An empty field takes no room in the record.
  return {
    values: Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)),
    problems,
  };
}

/** `Code tournée n° 2` becomes `code_tournee_n_2`. */
export function keyFrom(labelText: string): string {
  const key = labelText
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 60);
  return key === '' ? 'champ' : key;
}
/** The key, with a number when it is taken. */
export function freeKey(wanted: string, taken: ReadonlySet<string>): string {
  let key = wanted;
  for (let n = 2; taken.has(key); n += 1) key = `${wanted.slice(0, 56)}_${n.toString()}`;
  return key;
}
